import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLAG_LICENCE_URLS, checkFlagProvenance, isAttributionFlagLicence, isCatalogueFlag } from '@mbrg/shared';
import type { FlagLicence } from '@mbrg/shared';
import { describe, expect, it } from 'vitest';
import { pngRgbaCodec } from '../src/io/png-codec';

// Spec 052 T4.9: the regional flag catalogue provenance manifest, rasters, digests and zone keys.

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const catalogueDir = join(root, 'tools', 'build-map', 'data', 'flags-regions');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const ISO2_BY_ISO3: Readonly<Record<string, string>> = {
  ESP: 'ES', USA: 'US', DEU: 'DE', ITA: 'IT', FRA: 'FR', GBR: 'GB', PRT: 'PT', CHE: 'CH', AUT: 'AT',
  NLD: 'NL', BEL: 'BE', POL: 'PL', UKR: 'UA', RUS: 'RU', CAN: 'CA', MEX: 'MX', BRA: 'BR', ARG: 'AR',
  COL: 'CO', VEN: 'VE', CHL: 'CL', PER: 'PE', AUS: 'AU', JPN: 'JP',
};

interface Entry {
  key: string;
  id: string;
  country: string;
  zoneCode?: string;
  name: string;
  nameLocal: string;
  file: string;
  qid: string;
  evidence: string;
  source: string;
  sourceFile: string;
  sourceSha1: string;
  sourceTimestamp: string;
  licence: string;
  licenceUrl: string;
  attribution: string;
  attributionRequested?: boolean;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
}
interface Omitted {
  country: string;
  name: string;
  zoneCode?: string;
  qid?: string;
  reason: string;
}
interface Manifest {
  generated: string;
  source: string;
  raster: { width: number; height: number; fit: string };
  licenceAudit: string;
  count: number;
  flags: Entry[];
  omitted: Omitted[];
}

const manifest = JSON.parse(readFileSync(join(catalogueDir, 'manifest.json'), 'utf8')) as Manifest;
const zoneKeys = new Map<string, Set<string>>();
for (const [iso3, iso2] of Object.entries(ISO2_BY_ISO3)) {
  const file = join(root, 'apps', 'web', 'public', 'library', 'countries', `${iso2}.json`);
  const json = JSON.parse(readFileSync(file, 'utf8')) as { zones: { k: string }[] };
  zoneKeys.set(iso3, new Set(json.zones.map((z) => z.k)));
}

describe('spec 052 T4.9 the regional flag catalogue and its provenance', () => {
  it('manifest lists regional entries with valid provenance, unique ids, Spanish and local names and a zone key when present', () => {
    expect(manifest.count).toBe(manifest.flags.length);
    expect(manifest.source).toContain('Wikimedia Commons');
    expect(manifest.source).toContain('Wikidata');
    expect(manifest.raster).toStrictEqual({ width: 64, height: 42, fit: 'contain, transparent padding, aspect preserved' });
    expect(manifest.licenceAudit).toContain('Public domain, CC0, CC BY or CC BY-SA');
    expect(manifest.count).toBeGreaterThan(500);
    expect(manifest.flags.some((entry) => entry.licence.startsWith('CC-BY'))).toBe(true);
    expect(manifest.flags.filter((entry) => entry.licence.startsWith('CC-BY')).length).toBe(184);
    expect(new Set(manifest.flags.map((e) => e.key)).size).toBe(manifest.flags.length);
    expect(new Set(manifest.flags.map((e) => e.id)).size).toBe(manifest.flags.length);
    for (const entry of manifest.flags) {
      expect(entry.key, entry.name).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
      expect(entry.country, entry.key).toMatch(/^[A-Z]{3}$/);
      expect(entry.id, entry.key).toBe(`region:${entry.country.toLowerCase()}:${entry.id.split(':')[2]}`);
      expect(entry.id, entry.key).toMatch(/^region:[a-z]{3}:[a-z0-9-]+$/);
      expect(entry.name.length, entry.key).toBeGreaterThan(0);
      expect(entry.nameLocal.length, entry.key).toBeGreaterThan(0);
      expect(entry.qid, entry.key).toMatch(/^Q\d+$/);
      expect(entry.evidence.length, entry.key).toBeGreaterThan(20);
      expect(entry.file, entry.key).toBe(`${entry.key}.png`);
      expect(entry.source, entry.key).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(entry.sourceFile, entry.key).toMatch(/^File:/);
      expect(entry.sourceSha1, entry.key).toMatch(/^[0-9a-f]{40}$/);
      expect(entry.licence, entry.key).toMatch(/^(Public domain|CC0|CC-BY-(1\.0|2\.0|2\.5|3\.0|4\.0)|CC-BY-SA-(1\.0|2\.0|2\.5|3\.0|4\.0))$/);
      expect(entry.licence).not.toMatch(/NC|ND|OGL|GFDL|GPL/i);
      if (entry.licence.startsWith('CC-BY')) {
        expect(entry.licenceUrl, entry.key).toMatch(/^https:\/\/creativecommons\.org\/licenses\/(by|by-sa)\/\d\.\d\/$/);
      }
      expect(entry.attribution.length, entry.key).toBeGreaterThan(0);
      if (entry.licence.startsWith('CC-BY')) {
        // Credits page authors: no HTML, citation markers or wiki boilerplate, and no mid-word 200-character cut.
        expect(entry.attribution.length, entry.key).toBeLessThanOrEqual(200);
        expect(entry.attribution.trim(), entry.key).toBe(entry.attribution);
        expect(entry.attribution, entry.key).not.toMatch(/[<>]|<\/?ref|\[\s*\d+\s*\]|&(?:lt|gt|amp|nbsp|#\d+|#x[0-9a-f]+);|…$|\.\.\.$/i);
        expect(entry.attribution, entry.key).not.toMatch(/\bown work\b|wikimedia commons|this w3c|inkscape/i);
        expect(entry.attribution, entry.key).not.toMatch(/\s{2}|\s[,.;:)]/);
      }
      expect(entry.sha256, entry.key).toMatch(/^[0-9a-f]{64}$/);
      expect([entry.width, entry.height], entry.key).toStrictEqual([64, 42]);
      if (entry.zoneCode !== undefined) {
        const keys = zoneKeys.get(entry.country);
        expect(keys, entry.key).toBeDefined();
        expect(keys!.has(entry.zoneCode), `${entry.key} zone ${entry.zoneCode}`).toBe(true);
      } else if (ISO2_BY_ISO3[entry.country] !== undefined) {
        // A first-level region that is not a single zone (community, nation, region or department group).
        expect(entry.id, entry.key).toMatch(/^region:[a-z]{3}:/);
      }
    }
    const omittedCountries = new Set(manifest.omitted.map((o) => o.country));
    expect(omittedCountries.size).toBeGreaterThan(0);
    for (const omitted of manifest.omitted) {
      expect(omitted.country).toMatch(/^[A-Z]{3}$/);
      expect(omitted.name.length).toBeGreaterThan(0);
      expect(omitted.reason.length, omitted.name).toBeGreaterThan(10);
    }
  });

  it('includes the audited attribution, alternate and gallery files and omits logos with institution names', () => {
    const byKey = new Map(manifest.flags.map((entry) => [entry.key, entry]));
    // Attribution-only user templates keep the file's real licence: CC0 for Flanders, CC-BY-SA for the Heraldry files.
    expect(byKey.get('bel-flandes')?.licence).toBe('CC0');
    expect(byKey.get('bel-flandes')?.sourceFile).toBe('File:Flag of Flanders.svg');
    for (const key of ['mex-chihuahua', 'mex-durango', 'mex-colima', 'mex-oaxaca', 'mex-guerrero']) {
      expect(byKey.get(key)?.licence, key).toBe('CC-BY-SA-3.0');
      expect(byKey.get(key)?.attribution, key).toBe('Heraldry');
    }
    // A PD file whose author only asks for attribution keeps its PD status and is credited on credits.html.
    expect(byKey.get('mex-queretaro')?.licence).toBe('Public domain');
    expect(byKey.get('mex-queretaro')?.attribution).toBe('Heraldry');
    expect(byKey.get('mex-queretaro')?.attributionRequested).toBe(true);
    expect(manifest.flags.filter((entry) => entry.country === 'MEX')).toHaveLength(32);
    // Gallery replacements and alternates.
    expect(byKey.get('mex-tabasco')?.sourceFile).toBe('File:Flag of Tabasco.svg');
    expect(byKey.get('mex-tabasco')?.licence).toBe('CC-BY-SA-3.0');
    expect(byKey.get('jpn-niigata')?.sourceFile).toBe('File:Flag of Niigata Prefecture.png');
    expect(byKey.get('usa-misisipi')?.sourceFile).toBe('File:Mississippi flag.png');
    expect(byKey.get('usa-misisipi')?.licence).toBe('CC0');
    expect(byKey.get('fra-guadalupe')?.sourceFile).toBe('File:Unofficial flag of Guadeloupe (local).svg');
    expect(byKey.get('fra-paises-del-loira')?.sourceFile).toBe('File:Cultural flag of Pays-de-la-Loire.svg');
    expect(byKey.get('fra-guayana-francesa')?.sourceFile).toBe('File:Flag of French Guiana.svg');
    expect(byKey.get('fra-mayotte')?.sourceFile).toBe('File:Flag of Mayotte (local).svg');
    expect(byKey.get('fra-occitania')?.sourceFile).toBe('File:Flag of R\u00e9gion Occitanie (symbol only).svg');
    expect(byKey.get('ita-lacio')?.sourceFile).toBe('File:Flag of Lazio (textless).svg');
    // Logos with institution names and flags without an accepted free file stay omitted.
    expect(byKey.get('fra-gran-este')).toBeUndefined();
    expect(byKey.get('chl-arica-y-parinacota')).toBeUndefined();
    expect(manifest.omitted.find((o) => o.country === 'FRA' && o.name === 'Gran Este')?.reason).toContain('logo');
    expect(manifest.omitted.find((o) => o.country === 'CHL' && o.name === 'Arica y Parinacota')?.reason).toContain('logo');
    expect(manifest.omitted.filter((o) => o.country === 'JPN').map((o) => o.name).sort()).toStrictEqual(['Hiroshima', 'Shiga', 'Tochigi']);
    expect(manifest.omitted.filter((o) => o.country === 'FRA').map((o) => o.name).sort()).toStrictEqual(['Altos de Francia', 'Gran Este', 'Isla de Francia', 'Reuni\u00f3n']);
  });

  it('every regional PNG is a 64 x 42 RGBA cell whose raw digest the server accepts and whose provenance passes checkFlagProvenance', () => {
    const atlasSha256 = 'a'.repeat(64);
    const descriptor = { file: 'flags.png' as const, width: 64, height: 42, columns: 1, count: 1, sha256: atlasSha256 };
    for (const entry of manifest.flags) {
      const bytes = new Uint8Array(readFileSync(join(catalogueDir, entry.file)));
      expect(sha256(bytes), entry.key).toBe(entry.sha256);
      expect(bytes.length, entry.key).toBe(entry.bytes);
      expect(bytes.length).toBeLessThanOrEqual(2_097_152);
      const decoded = pngRgbaCodec.decode(bytes);
      if (!decoded.ok) throw new Error(`${entry.key} does not decode`);
      expect([decoded.value.width, decoded.value.height], entry.key).toStrictEqual([64, 42]);
      expect(decoded.value.rgba.length, entry.key).toBe(64 * 42 * 4);
      const cellSha256 = sha256(decoded.value.rgba);
      const licence: FlagLicence = entry.licence === 'Public domain' ? 'PD' : entry.licence === 'CC0' ? 'CC0' : (entry.licence as FlagLicence);
      expect(isCatalogueFlag(cellSha256, licence), entry.key).toBe(true);
      const licenceUrl = licence === 'PD' ? undefined : licence === 'CC0' ? CC0_URL : isAttributionFlagLicence(licence) ? FLAG_LICENCE_URLS[licence] : undefined;
      if (isAttributionFlagLicence(licence)) expect(entry.licenceUrl, entry.key).toBe(licenceUrl);
      const provenanceEntry = {
        slot: 0,
        origin: 'catalogue',
        licence,
        ...(licenceUrl === undefined ? {} : { licenceUrl }),
        sourceUrl: entry.source,
        author: entry.attribution,
        cellSha256,
      };
      const facts = { descriptor, cellSha256: [cellSha256], isCatalogueFlag };
      expect(checkFlagProvenance({ atlasSha256, flags: [provenanceEntry] }, facts), entry.key).toStrictEqual({ ok: true, value: { atlasSha256, flags: [provenanceEntry] } });
    }
  });

  it('holds exactly the manifest, sources, provenance note, builder and rasters; the data stays compact', () => {
    const files = readdirSync(catalogueDir).sort();
    expect(files).toStrictEqual(
      ['PROVENANCE.md', 'build-catalogue.mjs', 'manifest.json', 'sources.json', ...manifest.flags.map((e) => e.file)].sort(),
    );
    expect(manifest.flags.every((e) => existsSync(join(catalogueDir, e.file)))).toBe(true);
    expect(readFileSync(join(catalogueDir, 'PROVENANCE.md'), 'utf8')).toContain('flags-regions');
    const totalBytes = manifest.flags.reduce((sum, e) => sum + statSync(join(catalogueDir, e.file)).size, 0);
    expect(totalBytes).toBeLessThan(900 * 1024);
  });
});
