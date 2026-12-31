// The encrypted archive of a backup: only the private key opens it, and a changed, cut or extended file is refused.
import { describe, expect, it } from 'vitest';
import { BackupFormatError, CHUNK_BYTES, encryptArchive, encryptedSize, generateBackupKeys, unpackArchive, type ArchiveEntry } from '../src/service/backup-format';

const entry = (name: string, bytes: Uint8Array, size = bytes.length): ArchiveEntry => ({
  name,
  size,
  async *read() {
    for (let i = 0; i < bytes.length; i += 7_000) yield bytes.subarray(i, i + 7_000);
  },
});

const seal = async (publicKey: string, entries: readonly ArchiveEntry[]): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of encryptArchive(publicKey, entries)) chunks.push(chunk);
  return Buffer.concat(chunks);
};

/** The files of an archive fed to the reader in pieces of `step` bytes. */
const open = async (privateKey: string, sealed: Buffer, step = 1_000): Promise<Array<[string, Buffer]>> => {
  const files: Array<[string, Buffer]> = [];
  await unpackArchive(
    privateKey,
    (async function* () {
      for (let i = 0; i < sealed.length; i += step) yield sealed.subarray(i, i + step);
    })(),
    async (name) => {
      const parts: Buffer[] = [];
      return { write: async (d) => void parts.push(Buffer.from(d)), close: async () => void files.push([name, Buffer.concat(parts)]) };
    },
  );
  return files;
};

const codeOf = async (action: Promise<unknown>): Promise<string> => {
  try {
    await action;
  } catch (error) {
    if (error instanceof BackupFormatError) return error.code;
    throw error;
  }
  return 'no error';
};

const keys = generateBackupKeys();
const SEALED_CHUNK = CHUNK_BYTES + 16;
const HEADER = 40;
const big = Buffer.from(Array.from({ length: 3 * CHUNK_BYTES + 123 }, (_, i) => (i * 7) % 251));
const sample = [entry('mbrg.sqlite', big), entry('maps/a b/ñ.json', Buffer.from('{}')), entry('maps/empty', Buffer.alloc(0))];

describe('the backup archive', () => {
  it('gives back every file, whatever the pieces it is read in, and its size is known before it is written', async () => {
    const sealed = await seal(keys.publicKey, sample);
    expect(sealed.length).toBe(encryptedSize(sample));
    for (const step of [1, 65_552, sealed.length]) {
      if (step === 1 && sealed.length > 300_000) continue;
      const files = await open(keys.privateKey, sealed, step);
      expect(files.map(([n]) => n)).toStrictEqual(['mbrg.sqlite', 'maps/a b/ñ.json', 'maps/empty']);
      expect(files[0]![1].equals(big)).toBe(true);
    }
  });

  it('an archive that ends exactly on a chunk boundary', async () => {
    // 2 (name length) + 1 (name) + 8 (size) + data + 2 (end) = one chunk.
    const exact = [entry('a', Buffer.alloc(CHUNK_BYTES - 13, 3))];
    const sealed = await seal(keys.publicKey, exact);
    expect(sealed.length).toBe(HEADER + SEALED_CHUNK);
    expect(sealed.length).toBe(encryptedSize(exact));
    expect((await open(keys.privateKey, sealed))[0]![1].length).toBe(CHUNK_BYTES - 13);
  });

  it('two archives of the same data differ (a fresh key each time)', async () => {
    const a = await seal(keys.publicKey, sample);
    const b = await seal(keys.publicKey, sample);
    expect(a.equals(b)).toBe(false);
    expect(a.subarray(8, HEADER).equals(b.subarray(8, HEADER))).toBe(false);
  });

  it('a wrong key is refused', async () => {
    expect(await codeOf(open(generateBackupKeys().privateKey, await seal(keys.publicKey, sample)))).toBe('WRONG_KEY_OR_DAMAGED');
  });

  it('a public key, or nonsense, is not a private key', async () => {
    const sealed = await seal(keys.publicKey, sample);
    expect(await codeOf(open(keys.publicKey, sealed))).toBe('BAD_KEY');
    expect(await codeOf(open('nonsense', sealed))).toBe('BAD_KEY');
  });

  it('a tampered, cut or extended file is refused', async () => {
    const sealed = await seal(keys.publicKey, sample);
    const flip = (at: number): Buffer => {
      const copy = Buffer.from(sealed);
      copy[at] = copy[at]! ^ 1;
      return copy;
    };
    for (const at of [10, HEADER, HEADER + SEALED_CHUNK + 5, sealed.length - 1]) expect(await codeOf(open(keys.privateKey, flip(at))), `byte ${at}`).toBe('WRONG_KEY_OR_DAMAGED');
    expect(await codeOf(open(keys.privateKey, flip(0)))).toBe('NOT_A_BACKUP');
    // Cut inside a chunk, at a chunk boundary (every chunk left is genuine), and to nothing.
    for (const length of [sealed.length - 1, HEADER + SEALED_CHUNK, HEADER + 2 * SEALED_CHUNK]) expect(await codeOf(open(keys.privateKey, sealed.subarray(0, length))), `cut at ${length}`).toBe('WRONG_KEY_OR_DAMAGED');
    expect(await codeOf(open(keys.privateKey, sealed.subarray(0, 12)))).toBe('NOT_A_BACKUP');
    expect(await codeOf(open(keys.privateKey, Buffer.concat([sealed, Buffer.from('x')])))).toBe('WRONG_KEY_OR_DAMAGED');
    // Two chunks swapped.
    const a = sealed.subarray(HEADER, HEADER + SEALED_CHUNK);
    const b = sealed.subarray(HEADER + SEALED_CHUNK, HEADER + 2 * SEALED_CHUNK);
    expect(await codeOf(open(keys.privateKey, Buffer.concat([sealed.subarray(0, HEADER), b, a, sealed.subarray(HEADER + 2 * SEALED_CHUNK)])))).toBe('WRONG_KEY_OR_DAMAGED');
  });

  it('a file that no longer has the size it was listed with stops the backup', async () => {
    for (const size of [9, 11]) await expect(seal(keys.publicKey, [entry('a', Buffer.alloc(10), size)])).rejects.toThrow('changed size');
  });

  it('a name that would leave the folder is refused, written and read', async () => {
    for (const name of ['../x', '/x', 'a/../../x', 'a\\x', 'C:/x', 'a//x', '.', '']) await expect(seal(keys.publicKey, [entry(name, Buffer.alloc(1))]), JSON.stringify(name)).rejects.toThrow(BackupFormatError);
  });
});
