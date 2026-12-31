// The one place a backup leaves the server: a single S3 `PUT` (Cloudflare R2) signed with AWS Signature Version 4, and the
// ping that tells the watcher (healthchecks.io) the upload happened. Both addresses come from the settings; nothing here
// names a host, and no error carries an address, a key or a reply body.
//
// The body is streamed with its length declared. An upload counts only when the answer is 200 and its ETag is the MD5 of the
// bytes that were sent (what S3 and R2 give for a single PUT).
import { createHash, createHmac } from 'node:crypto';
import { startTimer } from './scheduler';

/** The largest single PUT R2 takes (5 GiB less 5 MiB). A larger backup needs a multipart upload, which this does not do. */
export const MAX_PUT_BYTES = 5 * 1024 ** 3 - 5 * 1024 ** 2;
/** However slowly it goes, an upload ends after this. */
const MAX_UPLOAD_MS = 6 * 60 * 60 * 1000;
const PING_TIMEOUT_MS = 10_000;
const PING_TRIES = 3;
const REGION = 'auto';
const UNSIGNED = 'UNSIGNED-PAYLOAD';

export type UploadCode = 'REFUSED' | 'UNREACHABLE' | 'STALLED' | 'CHECKSUM' | 'TOO_LARGE';

export class UploadError extends Error {
  readonly code: UploadCode;
  readonly status: number | undefined;
  constructor(code: UploadCode, options: { status?: number; cause?: unknown } = {}) {
    super('the backup was not uploaded', options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'UploadError';
    this.code = code;
    this.status = options.status;
  }
}

const two = (n: number): string => String(n).padStart(2, '0');

/** An instant as `YYYYMMDDTHHMMSSZ` (UTC), by the civil-from-days rule: only `clock.ts` reads the platform's calendar. */
export function amzDate(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const days = Math.floor(seconds / 86_400);
  const rest = seconds - days * 86_400;
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return `${String(year).padStart(4, '0')}${two(month)}${two(day)}T${two(Math.floor(rest / 3600))}${two(Math.floor(rest / 60) % 60)}${two(rest % 60)}Z`;
}

/** The name of an object: its instant and 8 random bytes, so that no backup ever replaces another. */
export const objectName = (ms: number, random: Uint8Array): string => `mbrg/${amzDate(ms)}-${Buffer.from(random).toString('hex')}.mbrgbak`;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const hmac = (key: string | Buffer, text: string): Buffer => createHmac('sha256', key).update(text).digest();

/** The `Authorization` header of Signature Version 4 for a request with no query; `headers` are all signed, by lower-case name. */
export function authorizationOf(request: {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly payloadHash: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly region: string;
  readonly amzDate: string;
}): string {
  const names = Object.keys(request.headers).sort();
  const signed = names.join(';');
  const canonical = [request.method, request.path, '', ...names.map((n) => `${n}:${request.headers[n] as string}`), '', signed, request.payloadHash].join('\n');
  const day = request.amzDate.slice(0, 8);
  const scope = `${day}/${request.region}/s3/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${request.secretAccessKey}`, day), request.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', request.amzDate, scope, sha256(canonical)].join('\n')).digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${request.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
}

export interface PutOptions {
  /** `scheme://host[:port]`. */
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Characters that need no encoding in a path. */
  readonly key: string;
  /** The exact number of bytes `body` gives. */
  readonly size: number;
  readonly body: AsyncIterable<Uint8Array>;
  readonly now: number;
  /** The upload is given up when no byte moves, or no answer comes, for this long. */
  readonly stallMs: number;
  /** Stops it (a shutdown). */
  readonly signal: AbortSignal;
}

/**
 * Uploads one object. Throws an `UploadError`; a failure of `body` itself (a file that went away) is thrown as it is.
 */
export async function putObject(options: PutOptions): Promise<void> {
  if (options.size > MAX_PUT_BYTES) throw new UploadError('TOO_LARGE');
  const url = new URL(`${options.endpoint}/${options.bucket}/${options.key}`);
  const date = amzDate(options.now);
  const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': UNSIGNED, 'x-amz-date': date };
  const authorization = authorizationOf({ method: 'PUT', path: url.pathname, headers, payloadHash: UNSIGNED, accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey, region: REGION, amzDate: date });

  const stalled = new AbortController();
  let stall = (): void => undefined;
  let over = false;
  const moved = (): void => {
    if (over) return;
    stall();
    stall = startTimer(options.stallMs, () => stalled.abort());
  };
  const limit = startTimer(MAX_UPLOAD_MS, () => stalled.abort());

  const md5 = createHash('md5');
  const pieces = options.body[Symbol.asyncIterator]();
  let source: { readonly error: unknown } | undefined;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let next: IteratorResult<Uint8Array>;
      try {
        next = await pieces.next();
      } catch (error) {
        // Only the source's own failure: the stream refusing a piece after a cut connection is not one.
        source = { error };
        throw error;
      }
      moved();
      if (next.done === true) controller.close();
      else {
        md5.update(next.value);
        controller.enqueue(next.value);
      }
    },
  });

  try {
    moved();
    // `duplex` is what Node asks for a streamed body; its `RequestInit` type does not list it.
    const request = {
      method: 'PUT',
      headers: { 'x-amz-content-sha256': UNSIGNED, 'x-amz-date': date, authorization, 'content-length': String(options.size) },
      body,
      duplex: 'half' as const,
      redirect: 'error' as const,
      signal: AbortSignal.any([options.signal, stalled.signal]),
    };
    const reply = await fetch(url, request);
    await reply.body?.cancel().catch(() => undefined);
    if (reply.status !== 200) throw new UploadError('REFUSED', { status: reply.status });
    if (reply.headers.get('etag')?.replaceAll('"', '') !== md5.digest('hex')) throw new UploadError('CHECKSUM');
  } catch (error) {
    if (error instanceof UploadError) throw error;
    if (source !== undefined) throw source.error;
    throw new UploadError(stalled.signal.aborted ? 'STALLED' : 'UNREACHABLE', { cause: error });
  } finally {
    over = true;
    stall();
    limit();
    await pieces.return?.().catch(() => undefined);
  }
}

/** Calls the ping address; says whether it answered 2xx in one of a few tries. */
export async function ping(url: string, signal: AbortSignal): Promise<boolean> {
  for (let attempt = 0; attempt < PING_TRIES && !signal.aborted; attempt++) {
    const late = new AbortController();
    const cancel = startTimer(PING_TIMEOUT_MS, () => late.abort());
    try {
      const reply = await fetch(url, { signal: AbortSignal.any([signal, late.signal]), redirect: 'error' });
      await reply.body?.cancel().catch(() => undefined);
      if (reply.ok) return true;
    } catch {
      // the next try
    } finally {
      cancel();
    }
  }
  return false;
}
