// The encrypted archive of a backup, with node:crypto only. The server holds the PUBLIC key and can write a backup but never
// open one; the private key stays with the operator.
//
//   header  "MBRGBAK1" (8 bytes), the public key of a key pair made for this file alone (X25519, 32 bytes)
//   body    the archive in chunks of 65,536 bytes, each sealed with AES-256-GCM and followed by its 16-byte tag
//
// The file key is HKDF-SHA256 of the X25519 shared secret, salted with both public keys. The nonce of a chunk is its number
// and, in the last byte, whether it is the last one: a file that is changed, reordered, cut or extended does not open.
//
//   archive  for each file: name length (2 bytes), name (UTF-8), size (8 bytes), the bytes; then a name length of 0
//
// Both directions work on a stream: no more than a chunk or two is held in memory.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, hkdfSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { drawBytes } from '../secret';
import type { RandomBytes } from '../secret';

export const CHUNK_BYTES = 65_536;
const TAG_BYTES = 16;
const MAGIC = Buffer.from('MBRGBAK1', 'latin1');
const HEADER_BYTES = MAGIC.length + 32;
const INFO = 'mbrg-backup-v1';
const NAME_MAX = 4_096;
/** The DER prefixes of an X25519 public (SPKI) and private (PKCS8) key: 32 bytes follow each. */
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');

export type BackupFormatCode = 'BAD_KEY' | 'NOT_A_BACKUP' | 'WRONG_KEY_OR_DAMAGED' | 'BAD_ENTRY' | 'SIZE_CHANGED';

export class BackupFormatError extends Error {
  readonly code: BackupFormatCode;
  constructor(code: BackupFormatCode, message: string) {
    super(message);
    this.name = 'BackupFormatError';
    this.code = code;
  }
}

/** One file of an archive: its name inside it, its size now and its bytes. */
export interface ArchiveEntry {
  readonly name: string;
  readonly size: number;
  read(): AsyncIterable<Uint8Array>;
}

/** Where one unpacked file goes. */
export interface EntrySink {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/** A relative path of plain segments with `/`: nothing that could leave the folder it is unpacked into, on any system. */
export const isSafeEntryName = (name: string): boolean =>
  name.length > 0 && Buffer.byteLength(name) <= NAME_MAX && !/[\\:\0]/.test(name) && name.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

const badKey = (): BackupFormatError => new BackupFormatError('BAD_KEY', 'not a backup key of the expected kind');

const keyFrom = (text: string, prefix: Buffer, make: (der: Buffer) => KeyObject): KeyObject => {
  const der = Buffer.from(text.trim(), 'base64');
  if (der.length !== prefix.length + 32 || !der.subarray(0, prefix.length).equals(prefix)) throw badKey();
  return make(der);
};
const publicKeyOf = (text: string): KeyObject => keyFrom(text, SPKI, (key) => createPublicKey({ key, format: 'der', type: 'spki' }));
const privateKeyOf = (text: string): KeyObject => keyFrom(text, PKCS8, (key) => createPrivateKey({ key, format: 'der', type: 'pkcs8' }));
const rawOf = (publicKey: KeyObject): Buffer => publicKey.export({ format: 'der', type: 'spki' }).subarray(SPKI.length);

/** A new X25519 pair: any 32 random bytes are a private key. */
const newPair = (random: RandomBytes | undefined): { publicKey: KeyObject; privateKey: KeyObject } => {
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8, drawBytes(32, random)]), format: 'der', type: 'pkcs8' });
  return { privateKey, publicKey: createPublicKey(privateKey) };
};

/** A key pair as text: the public one for the server's settings, the private one for the operator to keep. */
export function generateBackupKeys(random?: RandomBytes): { publicKey: string; privateKey: string } {
  const pair = newPair(random);
  return {
    publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}

const fileKey = (privateKey: KeyObject, publicKey: KeyObject, ephemeral: Buffer, recipient: Buffer): Buffer =>
  Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey }), Buffer.concat([ephemeral, recipient]), INFO, 32));

const nonceOf = (chunk: number, last: boolean): Buffer => {
  const nonce = Buffer.alloc(12);
  nonce.writeUIntBE(chunk, 5, 6);
  nonce[11] = last ? 1 : 0;
  return nonce;
};

/** Bytes of the plain archive of `entries`. */
const archiveBytes = (entries: readonly ArchiveEntry[]): number => entries.reduce((sum, e) => sum + 2 + Buffer.byteLength(e.name) + 8 + e.size, 2);

/** The exact size of the encrypted file of `entries`, known before a byte is read (the upload declares it). */
export function encryptedSize(entries: readonly ArchiveEntry[]): number {
  const plain = archiveBytes(entries);
  return HEADER_BYTES + plain + TAG_BYTES * Math.ceil(plain / CHUNK_BYTES);
}

/** The plain archive, piece by piece; a file that is not the size it was listed with stops it. */
async function* archive(entries: readonly ArchiveEntry[]): AsyncGenerator<Uint8Array> {
  for (const entry of entries) {
    if (!isSafeEntryName(entry.name)) throw new BackupFormatError('BAD_ENTRY', 'a file name cannot go into a backup');
    const name = Buffer.from(entry.name, 'utf8');
    const head = Buffer.alloc(2 + name.length + 8);
    head.writeUInt16BE(name.length, 0);
    name.copy(head, 2);
    head.writeBigUInt64BE(BigInt(entry.size), 2 + name.length);
    yield head;
    let read = 0;
    for await (const piece of entry.read()) {
      read += piece.length;
      if (read > entry.size) break;
      yield piece;
    }
    if (read !== entry.size) throw new BackupFormatError('SIZE_CHANGED', 'a file changed size while it was read');
  }
  yield Buffer.alloc(2);
}

/** The encrypted file of `entries` for the holder of the private key of `publicKey`. */
export async function* encryptArchive(publicKey: string, entries: readonly ArchiveEntry[], random?: RandomBytes): AsyncGenerator<Buffer> {
  const recipient = publicKeyOf(publicKey);
  const pair = newPair(random);
  const ephemeral = rawOf(pair.publicKey);
  const key = fileKey(pair.privateKey, recipient, ephemeral, rawOf(recipient));
  let number = 0;
  const seal = (plain: Buffer, last: boolean): Buffer => {
    const cipher = createCipheriv('aes-256-gcm', key, nonceOf(number++, last));
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };
  yield Buffer.concat([MAGIC, ephemeral]);
  const buffer = Buffer.alloc(CHUNK_BYTES);
  let filled = 0;
  for await (const piece of archive(entries)) {
    for (let at = 0; at < piece.length; ) {
      // A full chunk is sealed only once something follows it: the last one is marked as such.
      if (filled === CHUNK_BYTES) {
        yield seal(buffer, false);
        filled = 0;
      }
      const take = Math.min(CHUNK_BYTES - filled, piece.length - at);
      buffer.set(piece.subarray(at, at + take), filled);
      filled += take;
      at += take;
    }
  }
  yield seal(buffer.subarray(0, filled), true);
}

const damaged = (): BackupFormatError => new BackupFormatError('WRONG_KEY_OR_DAMAGED', 'the private key is not the one of this backup, or the file is damaged');
const notABackup = (): BackupFormatError => new BackupFormatError('NOT_A_BACKUP', 'the file is not a backup of this server');

/** Reads an exact number of bytes at a time from a stream of pieces. */
class Reader {
  private held: Buffer = Buffer.alloc(0);
  private readonly pieces: AsyncIterator<Uint8Array>;
  constructor(source: AsyncIterable<Uint8Array>) {
    this.pieces = source[Symbol.asyncIterator]();
  }
  /** Up to `length` bytes; fewer only at the end. */
  async upTo(length: number): Promise<Buffer> {
    const parts = [this.held];
    let size = this.held.length;
    while (size < length) {
      const next = await this.pieces.next();
      if (next.done === true) break;
      parts.push(Buffer.from(next.value.buffer, next.value.byteOffset, next.value.byteLength));
      size += next.value.byteLength;
    }
    const all = parts.length === 1 ? this.held : Buffer.concat(parts, size);
    this.held = all.subarray(Math.min(length, all.length));
    return all.subarray(0, Math.min(length, all.length));
  }
}

/** The authenticated plain text of an encrypted file, chunk by chunk. */
async function* decrypt(privateKey: string, source: AsyncIterable<Uint8Array>): AsyncGenerator<Buffer> {
  const own = privateKeyOf(privateKey);
  const reader = new Reader(source);
  const header = await reader.upTo(HEADER_BYTES);
  if (header.length < HEADER_BYTES || !header.subarray(0, MAGIC.length).equals(MAGIC)) throw notABackup();
  const ephemeral = Buffer.from(header.subarray(MAGIC.length));
  let key: Buffer;
  try {
    key = fileKey(own, createPublicKey({ key: Buffer.concat([SPKI, ephemeral]), format: 'der', type: 'spki' }), ephemeral, rawOf(createPublicKey(own)));
  } catch {
    throw damaged();
  }
  let sealed = await reader.upTo(CHUNK_BYTES + TAG_BYTES);
  for (let number = 0; ; number++) {
    const next = sealed.length === CHUNK_BYTES + TAG_BYTES ? await reader.upTo(CHUNK_BYTES + TAG_BYTES) : Buffer.alloc(0);
    const last = next.length === 0;
    if (sealed.length < TAG_BYTES) throw damaged();
    let plain: Buffer;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonceOf(number, last));
      decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
      plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]);
    } catch {
      throw damaged();
    }
    yield plain;
    if (last) return;
    sealed = next;
  }
}

/**
 * Opens an encrypted file and hands every file in it to `open`; answers how many. It throws at the first thing that is
 * wrong, and a cut file is only known to be wrong at its end: the caller keeps what was written only if this returns.
 */
export async function unpackArchive(privateKey: string, source: AsyncIterable<Uint8Array>, open: (name: string, size: number) => Promise<EntrySink>): Promise<number> {
  const reader = new Reader(decrypt(privateKey, source));
  const exactly = async (length: number): Promise<Buffer> => {
    const bytes = await reader.upTo(length);
    if (bytes.length !== length) throw damaged();
    return bytes;
  };
  for (let files = 0; ; files++) {
    const length = (await exactly(2)).readUInt16BE(0);
    if (length === 0) {
      if ((await reader.upTo(1)).length !== 0) throw damaged();
      return files;
    }
    const name = (await exactly(length)).toString('utf8');
    if (!isSafeEntryName(name)) throw new BackupFormatError('BAD_ENTRY', 'the backup names a file outside its folder');
    const size = Number((await exactly(8)).readBigUInt64BE(0));
    const sink = await open(name, size);
    try {
      for (let left = size; left > 0; ) {
        const piece = await exactly(Math.min(left, CHUNK_BYTES));
        await sink.write(piece);
        left -= piece.length;
      }
    } finally {
      await sink.close();
    }
  }
}
