import { build } from 'vite';
import { describe, expect, it } from 'vitest';

// Spec 052 FR-956, NFR-283: what the web bundles from `@mbrg/build-map/importer` holds no pngjs, no shapefile and no
// Node built-in (Vite would replace one with its `__vite-browser-external` stub). Built in memory.
const ROOT = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');

interface Chunk {
  type: string;
  fileName: string;
  code?: string;
  moduleIds?: string[];
  isEntry?: boolean;
  imports?: string[];
  source?: string | Uint8Array;
}

describe('FR-956 NFR-283 the browser importer bundle', () => {
  it('holds no pngjs, shapefile or node built-in', async () => {
    const result = (await build({
      root: ROOT,
      configFile: false,
      logLevel: 'silent',
      build: { write: false, target: 'es2022', minify: false, rollupOptions: { input: '@mbrg/build-map/importer', preserveEntrySignatures: 'strict' } },
    })) as { output: Chunk[] };
    const chunks = result.output.filter((o) => o.type === 'chunk');
    const ids = chunks.flatMap((c) => c.moduleIds ?? []).map((id) => id.replaceAll('\\', '/'));
    expect(ids.some((id) => id.endsWith('tools/build-map/src/importer/import.ts'))).toBe(true);
    expect(ids.filter((id) => /pngjs|shapefile|node:|browser-external|\/io\/|\/cli\//.test(id))).toStrictEqual([]);
    const code = chunks.map((c) => c.code ?? '').join('\n');
    expect(code).toContain('convertMap');
    expect(code).not.toMatch(/["']node:|__vite-browser-external|["']pngjs["']|["']shapefile["']/);
  }, 120_000);
});

describe('spec 052 M3 the importer is a lazy chunk', () => {
  it('the first load of the viewer holds no importer and no import engine', async () => {
    const result = (await build({ root: ROOT, configFile: `${ROOT}vite.config.ts`, logLevel: 'silent', build: { write: false } })) as { output: Chunk[] };
    const chunks = new Map(result.output.filter((o) => o.type === 'chunk').map((c) => [c.fileName, c]));
    // the entry and everything it imports statically
    const loaded = [...chunks.values()].filter((c) => c.isEntry);
    expect(loaded.length).toBeGreaterThan(0);
    for (const chunk of loaded) for (const name of chunk.imports ?? []) if (!loaded.includes(chunks.get(name)!)) loaded.push(chunks.get(name)!);
    const ids = loaded.flatMap((c) => c.moduleIds ?? []).map((id) => id.replaceAll('\\', '/'));
    expect(ids.filter((id) => /tools\/build-map|core\/import-engine|core\/import-geometry/.test(id))).toStrictEqual([]);
    // Spec 052 FR-990, T4.9: the built-in and regional flag catalogue chunks are never part of the initial page load.
    expect(ids.filter((id) => /flag-catalogue-data|flag-catalogue-regions-data|flag-catalogue-regions\/|flag-catalogue-regions-(loaders|countries)|flag-catalogue\.ts/.test(id))).toStrictEqual([]);
  }, 120_000);

  it('a page that starts the worker gets the importer as a separate file, not in its own chunk', async () => {
    const result = (await build({
      root: ROOT,
      configFile: false,
      logLevel: 'silent',
      build: { write: false, target: 'es2022', minify: false, rollupOptions: { input: `${ROOT}src/ui/import-worker.ts`, preserveEntrySignatures: 'strict' } },
    })) as { output: Chunk[] };
    const ids = result.output.flatMap((o) => o.moduleIds ?? []).map((id) => id.replaceAll('\\', '/'));
    expect(ids.filter((id) => /tools\/build-map|core\/import-engine/.test(id))).toStrictEqual([]);
    const worker = result.output.find((o) => o.fileName.includes('import-worker-main'));
    expect(worker).toBeDefined();
    const code = worker!.code ?? (typeof worker!.source === 'string' ? worker!.source : new TextDecoder().decode(worker!.source));
    expect(code).toContain('coordinates-not-degrees');
    expect(code).not.toMatch(/__vite-browser-external|["']node:|["']pngjs["']|["']shapefile["']/);
  }, 120_000);
});
