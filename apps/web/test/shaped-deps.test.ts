import { describe, expect, it } from 'vitest';
import webManifestRaw from '../package.json?raw';

// The dependency set of spec 005 (merged at 2f6f25c): spec 006 adds none. Spec 008 adds only its internal workspace
// @mbrg/protocol to the viewer (M5, decision H4 and D30: no third-party package).
const WEB_005 = {
  name: '@mbrg/web',
  version: '0.0.0',
  dependencies: { '@mbrg/build-map': '*', '@mbrg/protocol': '*', '@mbrg/shared': '*', '@mbrg/sim': '*', three: '0.186.1' },
  devDependencies: { '@types/three': '0.186.0', vite: '8.3.4' },
};

describe('spec 006 dependencies', () => {
  it('NFR-42 the viewer manifest dependencies equal the spec 005 set plus the workspace @mbrg/protocol (D30)', () => {
    const manifest = JSON.parse(webManifestRaw) as Record<string, unknown>;
    expect(manifest.dependencies).toStrictEqual(WEB_005.dependencies);
    expect(manifest.devDependencies).toStrictEqual(WEB_005.devDependencies);
    expect(manifest.peerDependencies).toBeUndefined();
    expect(manifest.optionalDependencies).toBeUndefined();
  });
});
