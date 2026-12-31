// A local stand-in for Cloudflare R2 (S3 PUT) and for the healthchecks.io ping, on 127.0.0.1. Nothing leaves the machine.
// An object is stored only when its whole declared body arrived, as S3 does; its ETag is the MD5 of the bytes.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { BackupSettings } from '../../src/service/settings';
import { generateBackupKeys } from '../../src/service/backup-format';

/** How the next PUT is answered; `ok` is the ordinary one. */
export type PutMode = 'ok' | 'refuse' | 'cut' | 'stall' | 'silent' | 'slow' | 'bad-etag';

export interface FakeObject {
  readonly path: string;
  readonly bytes: Buffer;
  readonly headers: IncomingHttpHeaders;
}

export interface FakeS3 {
  readonly endpoint: string;
  readonly pingUrl: string;
  /** Objects stored, in order. */
  readonly objects: FakeObject[];
  /** PUT requests received, completed or not. */
  puts(): number;
  pings(): number;
  /** The mode of the following PUTs. */
  mode: PutMode;
  /** The status of the following pings. */
  pingStatus: number;
  /** Runs when a PUT arrives, before its body is read (the backup is mid-flight then). */
  onPut: (() => void | Promise<void>) | undefined;
  close(): Promise<void>;
}

export async function fakeS3(): Promise<FakeS3> {
  const objects: FakeObject[] = [];
  let puts = 0;
  let pings = 0;
  const state = { mode: 'ok' as PutMode, pingStatus: 200, onPut: undefined as FakeS3['onPut'] };

  const receive = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    puts += 1;
    await state.onPut?.();
    const mode = state.mode;
    if (mode === 'refuse') {
      req.resume();
      req.on('end', () => res.writeHead(403, { connection: 'close' }).end('<Error><Code>AccessDenied</Code></Error>'));
      return;
    }
    if (mode === 'stall') return; // the body is never read and no answer comes
    const chunks: Buffer[] = [];
    let received = 0;
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      received += chunk.length;
      if (mode === 'cut' && received > Number(req.headers['content-length']) / 2) req.socket.destroy();
      if (mode === 'slow') {
        req.pause();
        setTimeout(() => req.resume(), 20);
      }
    });
    req.on('end', () => {
      const bytes = Buffer.concat(chunks);
      if (mode === 'silent') return; // the whole body arrived, the answer never does
      objects.push({ path: req.url ?? '', bytes, headers: req.headers });
      const etag = mode === 'bad-etag' ? '0'.repeat(32) : createHash('md5').update(bytes).digest('hex');
      res.writeHead(200, { etag: `"${etag}"` }).end();
    });
    req.on('error', () => undefined);
  };

  const server = createServer((req, res) => {
    if (req.url?.startsWith('/ping/')) {
      pings += 1;
      res.writeHead(state.pingStatus).end('OK');
      return;
    }
    if (req.method !== 'PUT') {
      res.writeHead(405).end();
      return;
    }
    void receive(req, res);
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const endpoint = `http://127.0.0.1:${address.port}`;
  return {
    endpoint,
    pingUrl: `${endpoint}/ping/check-uuid`,
    objects,
    puts: () => puts,
    pings: () => pings,
    get mode() {
      return state.mode;
    },
    set mode(value) {
      state.mode = value;
    },
    get pingStatus() {
      return state.pingStatus;
    },
    set pingStatus(value) {
      state.pingStatus = value;
    },
    get onPut() {
      return state.onPut;
    },
    set onPut(value) {
      state.onPut = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export const FAKE_ACCESS_KEY = 'FAKEACCESSKEY0123456789';
export const FAKE_SECRET_KEY = 'fake/secret+key0123456789abcdefghij';

/** Backup settings that point at the fake, with a fresh key pair. */
export function fakeBackupSettings(s3: FakeS3): { settings: BackupSettings; privateKey: string } {
  const keys = generateBackupKeys();
  return {
    privateKey: keys.privateKey,
    settings: { endpoint: s3.endpoint, bucket: 'mbrg-backups', accessKeyId: FAKE_ACCESS_KEY, secretAccessKey: FAKE_SECRET_KEY, publicKey: keys.publicKey, pingUrl: s3.pingUrl },
  };
}
