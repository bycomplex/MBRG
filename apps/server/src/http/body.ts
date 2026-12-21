// The bounded request body reader (spec 008 FR-298, FR-296 transport; plan 18.2 stage 3).
// - A body is at most 4,096 bytes. A declared `Content-Length` above it is answered `too-large` BEFORE any body byte is read;
//   a body without a length (chunked) is counted while it arrives and answered as soon as it passes 4,096 (exactly 4,096 is
//   read). Reading stops there: the rest is never buffered.
// - The bytes must be valid UTF-8 (a byte order mark is not skipped, so JSON rejects it), valid JSON, and the value must be
//   an object (not an array, `null`, a number, a text): anything else is `invalid-request` naming the field `body`.
//   The own-property rule and the unknown/missing field rules belong to the protocol readers (stage 4).
// - There is no extra "ASCII only" rule at this stage: every field that reaches the memo digest is checked by the protocol
//   readers (ids, kinds, numbers), which only accept ASCII, before the canonical content is hashed (plan 11, frozen format).

import type { IncomingMessage } from 'node:http';
import { startTimer } from '../service/scheduler';
import { errorReply } from '@mbrg/protocol';
import type { ErrorReply } from '@mbrg/protocol';

export const MAX_BODY_BYTES = 4096;

export type BodyParse = { readonly kind: 'body'; readonly value: Record<string, unknown> } | { readonly kind: 'error'; readonly error: ErrorReply };
/**
 * The result of reading a request body; `aborted` means the client went away (nothing can be answered); `timeout` (spec 052:
 * the reader has its own timer now, the listener's is longer) means the body did not arrive in time: the pipeline answers 408.
 */
export type BodyRead = BodyParse | { readonly kind: 'aborted' } | { readonly kind: 'timeout' };

const invalidBody = (): BodyParse => ({ kind: 'error', error: errorReply('invalid-request', ['body']) });

/** UTF-8 decoding that throws on a malformed sequence and keeps a leading byte order mark (JSON then refuses it). */
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The bytes of a body (at most 4,096) as a JSON object, or `invalid-request ['body']`. */
export function parseBodyBytes(bytes: Uint8Array): BodyParse {
  if (bytes.length > MAX_BODY_BYTES) return { kind: 'error', error: errorReply('too-large') };
  if (bytes.length === 0) return invalidBody();
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return invalidBody();
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalidBody();
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalidBody();
  // Spec 018 FR-490: `JSON.parse` keeps the last of two equal members, so a repeated `joinPolicy` is refused here, by name.
  if (repeatsMember(text, 'joinPolicy')) return { kind: 'error', error: errorReply('invalid-request', ['joinPolicy']) };
  // Spec 024 FR-546: the same for a repeated `community` (two keys in one creation are never read as the last one).
  if (repeatsMember(text, 'community')) return { kind: 'error', error: errorReply('invalid-request', ['community']) };
  // Spec 027 FR-575: a ranking names at most one window, so a repeated `period` is refused the same way.
  if (repeatsMember(text, 'period')) return { kind: 'error', error: errorReply('invalid-request', ['period']) };
  return { kind: 'body', value: value as Record<string, unknown> };
}

/**
 * Whether the top-level object of a JSON text (already known to parse) names `member` more than once. Only the member names at
 * depth 1 are looked at: a text inside a value, or inside a nested object, is never a member of the top level.
 */
export function repeatsMember(text: string, member: string): boolean {
  let depth = 0;
  let expectKey = false;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text.charAt(j) !== '"') j += text.charAt(j) === '\\' ? 2 : 1;
      if (depth === 1 && expectKey) {
        if ((JSON.parse(text.slice(i, j + 1)) as string) === member) seen += 1;
        expectKey = false;
      }
      i = j;
    } else if (c === '{' || c === '[') {
      depth += 1;
      expectKey = depth === 1 && c === '{';
    } else if (c === '}' || c === ']') depth -= 1;
    else if (c === ',' && depth === 1) expectKey = true;
  }
  return seen > 1;
}

/** The declared `Content-Length`, or undefined when there is none (the parser of Node refuses a malformed one). */
export function declaredLength(req: IncomingMessage): number | undefined {
  const text = req.headers['content-length'];
  if (typeof text !== 'string' || !/^[0-9]+$/.test(text)) return undefined;
  return Number(text);
}

/** `too-large` when the declared length passes the limit, decided without reading anything; otherwise undefined. */
export function tooLargeByLength(req: IncomingMessage): ErrorReply | undefined {
  const declared = declaredLength(req);
  return declared !== undefined && declared > MAX_BODY_BYTES ? errorReply('too-large') : undefined;
}

/** Whether the request carries a body: a declared length above 0, or a `Transfer-Encoding` (chunked). */
export function carriesBody(req: IncomingMessage): boolean {
  const declared = declaredLength(req);
  return declared === undefined ? req.headers['transfer-encoding'] !== undefined : declared > 0;
}

/**
 * Whether a body over the limit may still be unread: the length declared above 4,096, or a chunked body (its size is unknown)
 * that has not been read to its end. A reply sent in that state must close the connection, so the platform never drains it.
 */
export function unreadLargeBody(req: IncomingMessage): boolean {
  if (req.readableEnded) return false;
  const declared = declaredLength(req);
  return declared === undefined ? req.headers['transfer-encoding'] !== undefined : declared > MAX_BODY_BYTES;
}

type BytesRead = { readonly kind: 'bytes'; readonly bytes: Buffer } | { readonly kind: 'too-large' } | { readonly kind: 'aborted' } | { readonly kind: 'timeout' };

/**
 * Counts the bytes as they arrive; resolves once, at the end, at the limit (the rest is not buffered), when the client leaves,
 * or, when `timeoutMs` is given, when that long has passed without the end (spec 052: the listener's own request timeout is 65 s
 * for the uploads, so the 30 s of a normal body is kept here).
 */
function readBytes(req: IncomingMessage, timeoutMs?: number): Promise<BytesRead> {
  return new Promise<BytesRead>((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const stopTimer = timeoutMs === undefined ? undefined : startTimer(timeoutMs, () => finish({ kind: 'timeout' }));
    const finish = (result: BytesRead): void => {
      if (done) return;
      done = true;
      stopTimer?.();
      chunks.length = 0;
      resolve(result);
    };
    req.on('data', (chunk: Buffer) => {
      if (done) return; // keep draining: the reply is on its way and the connection closes after it
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        finish({ kind: 'too-large' });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => finish({ kind: 'bytes', bytes: Buffer.concat(chunks) }));
    req.on('error', () => finish({ kind: 'aborted' }));
    req.on('close', () => finish({ kind: 'aborted' }));
  });
}

/** Reads the body of a route that takes one: at most 4,096 bytes, then UTF-8, JSON, an object. */
export async function readBody(req: IncomingMessage, timeoutMs?: number): Promise<BodyRead> {
  const read = await readBytes(req, timeoutMs);
  if (read.kind === 'bytes') return parseBodyBytes(read.bytes);
  return read.kind === 'too-large' ? { kind: 'error', error: errorReply('too-large') } : read;
}

/**
 * A route that takes no body: a body over 4,096 bytes is `too-large` all the same (counted, never kept); a small one is read and
 * ignored (the request is answered as if it had none). Only the client leaving is `aborted`.
 */
export async function discardBody(req: IncomingMessage, timeoutMs?: number): Promise<{ readonly kind: 'ignored' } | { readonly kind: 'error'; readonly error: ErrorReply } | { readonly kind: 'aborted' } | { readonly kind: 'timeout' }> {
  if (!carriesBody(req)) return { kind: 'ignored' };
  const read = await readBytes(req, timeoutMs);
  if (read.kind === 'bytes') return { kind: 'ignored' };
  return read.kind === 'too-large' ? { kind: 'error', error: errorReply('too-large') } : read;
}

// Spec 052 FR-963, FR-967: the body of an upload is not parsed here. It goes, chunk by chunk, to a sink the route opened after
// every refusal that needs no body byte; the reader counts, waits for the sink (the request is paused meanwhile, so a slow
// disk slows the client instead of filling memory), and gives up at the total time.

/** Where an upload's bytes go (the service's staging file). The pipeline calls `abort` when the request ends in any way. */
export interface UploadSink {
  /** One chunk, in order. An error reply refuses the upload now (for example a bad frame or a full disk); a throw is a 500. */
  write(chunk: Uint8Array): Promise<ErrorReply | undefined>;
  /** Every byte arrived. An error reply refuses the upload. */
  end(): Promise<ErrorReply | undefined>;
  /**
   * The request is over, whatever happened: remove what was staged and give back what was reserved. Idempotent, and called
   * even after a success (a sink that handed its file over makes it a no-op). May run while a `write` is still pending.
   */
  abort(): void;
}

export type UploadRead = { readonly kind: 'done' } | { readonly kind: 'error'; readonly error: ErrorReply } | { readonly kind: 'aborted' } | { readonly kind: 'timeout' };

/**
 * Streams the body of an upload to `sink`. `declared` is the `Content-Length` the pipeline already checked against the cap; more
 * bytes than that are `too-large` (the parser of Node does not deliver them, this is the second guard). `timeoutMs` is the total
 * time for the whole body.
 */
export function readUpload(req: IncomingMessage, sink: UploadSink, declared: number, timeoutMs: number): Promise<UploadRead> {
  return new Promise<UploadRead>((resolve, reject) => {
    let done = false;
    const finish = (result: UploadRead): void => {
      if (done) return;
      done = true;
      stopTimer();
      resolve(result);
    };
    // The sink threw: that is not the client's doing, so it reaches the pipeline as an exception (a 500, logged closed).
    const fail = (error: unknown): void => {
      if (done) return;
      done = true;
      stopTimer();
      reject(error instanceof Error ? error : new Error('upload sink failed'));
    };
    const stopTimer = startTimer(timeoutMs, () => finish({ kind: 'timeout' }));
    const pump = async (): Promise<void> => {
      let total = 0;
      let reading = true;
      try {
        for await (const chunk of req as AsyncIterable<Buffer>) {
          if (done) return;
          total += chunk.length;
          if (total > declared) return finish({ kind: 'error', error: errorReply('too-large') });
          reading = false;
          const refusal = await sink.write(chunk);
          reading = true;
          if (refusal !== undefined) return finish({ kind: 'error', error: refusal });
        }
      } catch (error) {
        // A failure while the sink was working is the sink's; one while the request was read is the client leaving.
        return reading ? finish({ kind: 'aborted' }) : fail(error);
      }
      if (done) return;
      // The iterator also ends when the client left half way: a body shorter than declared never completed.
      if (total !== declared) return finish({ kind: 'aborted' });
      try {
        const refusal = await sink.end();
        finish(refusal === undefined ? { kind: 'done' } : { kind: 'error', error: refusal });
      } catch (error) {
        fail(error);
      }
    };
    void pump();
  });
}
