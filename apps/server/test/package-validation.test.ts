import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { mapDigestBytes } from '@mbrg/protocol';
import { sha256Bytes } from '../src/service/ids';
import { VALIDATION_ITEMS, validatePackage } from '../src/service/package-validation';
import type { ValidationLimits } from '../src/service/package-validation';
import { pngWith } from '../../../packages/shared/test/helpers/png-files';
import { bytesOf, frameOf, gridPackage } from './helpers/user-map-kit';

// Spec 052 T1.5 (FR-964, FR-965): every check the child makes, run in-process on small packages. The same code runs in the
// child process (`validator-child.test.ts` proves that); here each refusal is pinned by its closed item.

const LIMITS: ValidationLimits = { uploadBytes: 16 * 1024 * 1024, maxSide: 4096, maxTerritories: 10_000, maxFactions: 9_999 };
const pkg = gridPackage({ cols: 3, rows: 2, cell: 4 });
const refusedWith = async (frame: Uint8Array, limits: ValidationLimits = LIMITS): Promise<unknown> => {
  const verdict = await validatePackage(frame, limits);
  return verdict.ok ? 'ok' : verdict.kind === 'invalid-package' ? verdict.items : verdict.kind;
};
const withMap = (map: unknown) => frameOf({ ...pkg, map: bytesOf(JSON.stringify(map)) });
const mapOf = (): { territories: Array<{ id: number; owner: number; neighbors: number[] }> } => JSON.parse(new TextDecoder().decode(pkg.map));

describe('spec 052 T1.5 the checks of the child: a good package', () => {
  it('FR-964 a valid package gives its name, the digest of its three files, and its counts', async () => {
    const verdict = await validatePackage(frameOf(pkg, 'Mi mapa'), LIMITS);
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.name).toBe('Mi mapa');
    expect(verdict.territories).toBe(6);
    expect(verdict.factions).toBe(2);
    expect(verdict.digest).toBe(sha256Bytes(mapDigestBytes({ 'map.json': pkg.map, 'ids.png': pkg.ids, 'presentation.json': pkg.presentation })));
    expect(Buffer.from(verdict.files['ids.png']).equals(Buffer.from(pkg.ids))).toBe(true);
  });

  it('FR-964 a package at the exact caps is accepted; one over each cap is refused', async () => {
    expect(await refusedWith(frameOf(pkg), { ...LIMITS, maxSide: 12, maxTerritories: 6, maxFactions: 2 })).toBe('ok');
    expect(await refusedWith(frameOf(pkg), { ...LIMITS, maxSide: 11 })).toStrictEqual(['image-too-large']);
    expect(await refusedWith(frameOf(pkg), { ...LIMITS, maxTerritories: 5 })).toStrictEqual(['too-many-territories']);
    expect(await refusedWith(frameOf(pkg), { ...LIMITS, maxFactions: 1 })).toStrictEqual(['too-many-factions']);
    expect(await refusedWith(frameOf(pkg), { ...LIMITS, maxTerritories: 5, maxFactions: 1 })).toStrictEqual(['too-many-territories', 'too-many-factions']);
  });
});

describe('spec 052 T1.5 the checks of the child: every refusal by its closed item', () => {
  it('FR-964 a frame that is not a frame: bad magic, cut short, sizes that do not add up, over the upload cap', async () => {
    const good = frameOf(pkg);
    const wrongMagic = good.slice();
    wrongMagic[0] = 0x58;
    expect(await refusedWith(wrongMagic)).toStrictEqual(['bad-magic']);
    expect(await refusedWith(good.slice(0, good.length - 1))).toStrictEqual(['size-mismatch']);
    expect(await refusedWith(good.slice(0, 5))).toStrictEqual(['size-mismatch']);
    expect(await refusedWith(new Uint8Array(0))).toStrictEqual(['size-mismatch']);
    expect(await refusedWith(Uint8Array.from([...good, 0]))).toStrictEqual(['size-mismatch']);
    expect(await refusedWith(good, { ...LIMITS, uploadBytes: good.length - 1 })).toStrictEqual(['size-mismatch']);
  });

  it('FR-964 the flag files and the flags descriptor come together: one without the other is refused (the rest: upload-flags.test.ts)', async () => {
    const atlas = { name: 'flags.png', bytes: Uint8Array.from([1, 2, 3]) };
    expect(await refusedWith(frameOf(pkg, 'M', [atlas]))).toStrictEqual(['unknown-file']);
    expect(await refusedWith(frameOf(pkg, 'M', [{ name: 'provenance.json', bytes: bytesOf('{}') }]))).toStrictEqual(['unknown-file']);
    const presentation = { ...JSON.parse(new TextDecoder().decode(pkg.presentation)), flags: { file: 'flags.png', width: 64, height: 42, columns: 1, count: 1, sha256: 'a'.repeat(64) } };
    expect(await refusedWith(frameOf({ ...pkg, presentation: bytesOf(JSON.stringify(presentation)) }))).toStrictEqual(['missing-file']);
  });

  it('FR-964 JSON that does not parse is invalid-json, for either file, and only that', async () => {
    expect(await refusedWith(frameOf({ ...pkg, map: bytesOf('{ not json') }))).toStrictEqual(['invalid-json']);
    expect(await refusedWith(frameOf({ ...pkg, presentation: bytesOf('[1,') }))).toStrictEqual(['invalid-json']);
  });

  it('FR-964 an image that is not a PNG, is cut, or is the wrong kind is invalid-png', async () => {
    expect(await refusedWith(frameOf({ ...pkg, ids: bytesOf('GIF89a not a png at all') }))).toStrictEqual(['invalid-png']);
    expect(await refusedWith(frameOf({ ...pkg, ids: pkg.ids.slice(0, 40) }))).toStrictEqual(['invalid-png']);
    expect(await refusedWith(frameOf({ ...pkg, ids: pkg.ids.slice(0, pkg.ids.length - 8) }))).toStrictEqual(['invalid-png']);
    const flipped = pkg.ids.slice();
    flipped[flipped.length - 20] = flipped[flipped.length - 20]! ^ 1; // a bad checksum or data byte
    expect(await refusedWith(frameOf({ ...pkg, ids: flipped }))).toStrictEqual(['invalid-png']);
  });

  it('FR-965 a 1 KB file that declares a 30,000 px side is refused from its header, before any inflate or large allocation', async () => {
    const hostile = pngWith(30_000, 30_000, 2, new Uint8Array(deflateSync(new Uint8Array(100))));
    expect(hostile.length).toBeLessThan(1024);
    const started = performance.now();
    expect(await refusedWith(frameOf({ ...pkg, ids: hostile }))).toStrictEqual(['image-too-large']);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('FR-965 an inflate bomb (a small file that inflates to far more than its header says) is invalid-png and stops at the bound', async () => {
    // 8 x 8 declared (192 bytes + 8 filter bytes), 50 MB of zeros inside: node stops at the bound, nothing near 50 MB is built.
    const bomb = pngWith(8, 8, 2, new Uint8Array(deflateSync(new Uint8Array(50_000_000))));
    expect(bomb.length).toBeLessThan(100_000);
    expect(await refusedWith(frameOf({ ...pkg, ids: bomb }))).toStrictEqual(['invalid-png']);
  });

  it('FR-964 the map checks of the viewer apply: an asymmetric link, a territory with no pixels, a pixel id with no territory, a disconnected map is reported alone', async () => {
    const asymmetric = mapOf();
    asymmetric.territories[0]!.neighbors = asymmetric.territories[0]!.neighbors.filter((n) => n !== 2);
    expect(await refusedWith(withMap(asymmetric))).toStrictEqual(['asymmetric-adjacency']);

    const extra = mapOf();
    extra.territories.push({ id: 99, owner: 1, neighbors: [6] });
    extra.territories.find((t) => t.id === 6)!.neighbors.push(99);
    const missing = (await refusedWith(withMap(extra))) as string[];
    expect(missing).toContain('missing-territory-pixels');

    const fewer = mapOf();
    fewer.territories.pop();
    fewer.territories.forEach((t) => (t.neighbors = t.neighbors.filter((n) => n !== 6)));
    const unknown = (await refusedWith(frameOf({ ...pkg, map: bytesOf(JSON.stringify(fewer)), presentation: bytesOf(JSON.stringify({ factions: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], territories: fewer.territories.map((t) => ({ id: t.id, name: `C${t.id}` })) })) }))) as string[];
    expect(unknown).toContain('unknown-pixel-id');

    const alone = mapOf();
    alone.territories.push({ id: 99, owner: 1, neighbors: [] });
    expect(await refusedWith(withMap(alone))).toStrictEqual(['disconnected-map']);
  });

  it('FR-964 the presentation checks of the viewer apply: a repeated faction name, a repeated colour, an entry with no name', async () => {
    const presentation = JSON.parse(new TextDecoder().decode(pkg.presentation)) as { factions: Array<Record<string, unknown>>; territories: Array<Record<string, unknown>> };
    const sameName = structuredClone(presentation);
    sameName.factions[1]!.name = sameName.factions[0]!.name;
    expect(await refusedWith(frameOf({ ...pkg, presentation: bytesOf(JSON.stringify(sameName)) }))).toStrictEqual(['duplicate-faction-name']);
    const sameColor = structuredClone(presentation);
    sameColor.factions[0]!.color = '#112233';
    sameColor.factions[1]!.color = '#112233';
    expect(await refusedWith(frameOf({ ...pkg, presentation: bytesOf(JSON.stringify(sameColor)) }))).toStrictEqual(['duplicate-color']);
    const noName = structuredClone(presentation);
    noName.territories.pop();
    expect(await refusedWith(frameOf({ ...pkg, presentation: bytesOf(JSON.stringify(noName)) }))).toStrictEqual(['missing-presentation']);
  });

  it('FR-964 every kind a package error can be reported only once, in the order found', async () => {
    const bad = mapOf();
    for (const t of bad.territories) t.neighbors = [];
    const items = (await refusedWith(withMap(bad))) as string[];
    expect(items.length).toBeGreaterThan(0);
    expect(new Set(items).size).toBe(items.length);
  });

  it('FR-964 the extra closed items of the child are exactly this list', () => {
    expect(VALIDATION_ITEMS).toStrictEqual(['invalid-json', 'invalid-png', 'image-too-large', 'too-many-territories', 'too-many-factions', 'package-too-heavy', 'invalid-source', 'invalid-short-name', 'duplicate-short-name', 'invalid-english-name', 'duplicate-english-name']);
  });
});
