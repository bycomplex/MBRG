import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { realImportFs, runImportMode } from '../src/cli/import';
import { checkPngFile, fromRgb } from '../src/core/png-check';
import { buildPackageAsync, encodeIdPng, parseCuration, type ImportOutcome } from '../src/importer';
import { pngCodec } from '../src/io/png-codec';

// Spec 052 FR-956, NFR-284 (DU2): the CLI (synchronous, pngjs) and the browser path (asynchronous) give the same
// map.json and presentation.json and the same id image pixels.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const sample = join(root, 'tools', 'build-map', 'data', 'importer', 'sample');
const out = mkdtempSync(join(tmpdir(), 'mbrg-async-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

const bytes = (file: string): Uint8Array => new Uint8Array(readFileSync(join(sample, file)));

function decoded(png: Uint8Array): { width: number; height: number; pixels: Uint32Array } {
  const image = pngCodec.decode(png);
  if (!image.ok) throw new Error('unreadable png');
  return { width: image.value.width, height: image.value.height, pixels: fromRgb(image.value.rgb) };
}

async function asyncSample(): Promise<ImportOutcome> {
  const curation = parseCuration(bytes('curation.json'), 'curation.json');
  if (!curation.ok) throw new Error(JSON.stringify(curation.errors));
  const { primary, context } = curation.value;
  return buildPackageAsync({
    curation: curation.value,
    primary: { file: primary, bytes: bytes(primary) },
    context: context.map((file) => ({ file, bytes: bytes(file) })),
  });
}

describe('FR-956 NFR-284 the asynchronous path', () => {
  it('NFR-284 gives the CLI JSON byte for byte and the CLI pixels on the sample', async () => {
    let stderr = '';
    const status = runImportMode([`--curation=${join(sample, 'curation.json')}`, `--out=${out}`], {
      fs: realImportFs,
      root,
      stdout: () => undefined,
      stderr: (s) => (stderr += s),
    });
    expect([status, stderr]).toStrictEqual([0, '']);

    const outcome = await asyncSample();
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    expect(Buffer.from(outcome.files.map).equals(readFileSync(join(out, 'map.json')))).toBe(true);
    expect(Buffer.from(outcome.files.presentation).equals(readFileSync(join(out, 'presentation.json')))).toBe(true);
    expect(checkPngFile(outcome.files.image).ok).toBe(true);
    const cli = decoded(new Uint8Array(readFileSync(join(out, 'ids.png'))));
    const browser = decoded(outcome.files.image);
    expect([browser.width, browser.height]).toStrictEqual([cli.width, cli.height]);
    expect(Buffer.from(browser.pixels.buffer).equals(Buffer.from(cli.pixels.buffer))).toBe(true);
  }, 120_000);

  it('FR-956 encodes every 24-bit value and a non-square image', async () => {
    const pixels = Uint32Array.from([0, 1, 256, 65_536, 16_777_215, 0x123456]);
    const image = decoded(await encodeIdPng(3, 2, pixels));
    expect([image.width, image.height]).toStrictEqual([3, 2]);
    expect([...image.pixels]).toStrictEqual([...pixels]);
  });

  it('FR-956 a curation with flags fails without a flag codec, as an unreadable atlas', async () => {
    const outcome = await buildPackageAsync({
      curation: withFlags(),
      primary: { file: 'primary.json', bytes: bytes('primary.json') },
      context: [],
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.errors).toStrictEqual([{ kind: 'invalid-source', file: 'flags.png', reason: 'unreadable' }]);
  });
});

function withFlags() {
  const curation = parseCuration(bytes('curation.json'), 'curation.json');
  if (!curation.ok) throw new Error('bad sample');
  const first = curation.value.factions[0]!.key;
  return { ...curation.value, context: [], flags: { catalogue: 'flags', mapping: new Map([[first, 'xx']]) } };
}
