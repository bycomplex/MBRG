import { describe, expect, it } from 'vitest';
import webManifestRaw from '../package.json?raw';
import lockRaw from '../../../package-lock.json?raw';
import { botOwnedEntries } from './helpers/lock-owners';

// The dependency set of spec 005 (merged at 2f6f25c): spec 006 adds none. Spec 008 adds only its internal workspace
// @mbrg/protocol to the viewer (M5, decision H4 and D30: no third-party package).
const WEB_005 = {
  name: '@mbrg/web',
  version: '0.0.0',
  dependencies: { '@mbrg/build-map': '*', '@mbrg/protocol': '*', '@mbrg/shared': '*', '@mbrg/sim': '*', three: '0.186.1' },
  devDependencies: { '@types/three': '0.186.0', vite: '8.3.8' },
};
/** Every spec 008 workspace entry and its link (A1): apps/server, packages/protocol and node_modules/@mbrg/* of those. */
const SPEC_008_ENTRY = /^(?:apps\/server|packages\/protocol|node_modules\/@mbrg\/(?:server|protocol))$/;
// Vite 8.3.8 (security, GHSA-p4f5-76q4-ffq7) adds 7 to the 138 of spec 005: 6 optional development entries (the WebAssembly build of
// rolldown and what it needs) and tslib, which was already there but only the bot used it.
const LOCK_ENTRIES_005 = 145;
const LOCK_FNV_005 = '9a82cbb48ab958bd';

/** FNV-1a 64 over the UTF-8 bytes of a text. */
function fnv1a64(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(text)) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16);
}

describe('spec 006 dependencies', () => {
  it('NFR-42 the viewer manifest dependencies equal the spec 005 set plus the workspace @mbrg/protocol (D30)', () => {
    const manifest = JSON.parse(webManifestRaw) as Record<string, unknown>;
    expect(manifest.dependencies).toStrictEqual(WEB_005.dependencies);
    expect(manifest.devDependencies).toStrictEqual(WEB_005.devDependencies);
    expect(manifest.peerDependencies).toBeUndefined();
    expect(manifest.optionalDependencies).toBeUndefined();
  });

  it('NFR-42 the lockfile workspace entry of the viewer equals the spec 005 one plus the workspace @mbrg/protocol (D30)', () => {
    const lock = JSON.parse(lockRaw) as { packages: Record<string, Record<string, unknown>> };
    expect(lock.packages['apps/web']).toStrictEqual(WEB_005);
  });

  it('NFR-42 the lockfile lists the same packages and versions as at spec 005', () => {
    const lock = JSON.parse(lockRaw) as { packages: Record<string, { version?: string }> };
    // Spec 008 adds its own workspaces and their links only (NFR-53), spec 012 the bot workspace and discord.js with what only they need; the 005 entries are unchanged.
    const bot = botOwnedEntries(lock.packages);
    const keys = Object.keys(lock.packages)
      .filter((k) => !SPEC_008_ENTRY.test(k) && !bot.has(k))
      .sort();
    expect(keys).toHaveLength(LOCK_ENTRIES_005);
    const text = keys.map((k) => `${k}@${lock.packages[k]!.version ?? ''}`).join('\n');
    expect(fnv1a64(text)).toBe(LOCK_FNV_005);
  });
});
