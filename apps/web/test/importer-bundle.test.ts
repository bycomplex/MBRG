import { build } from 'vite';
import { describe, expect, it } from 'vitest';

// Spec 052 FR-956, NFR-283: what the web bundles from `@mbrg/build-map/importer` holds no pngjs, no shapefile and no
// Node built-in (Vite would replace one with its `__vite-browser-external` stub). Built in memory.
const ROOT = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');

interface Chunk {
  type: string;
  code?: string;
  moduleIds?: string[];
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
