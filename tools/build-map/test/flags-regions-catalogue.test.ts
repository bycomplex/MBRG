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
for (const file of readdirSync(join(root, 'apps', 'web', 'public', 'library', 'countries'))) {
  const json = JSON.parse(readFileSync(join(root, 'apps', 'web', 'public', 'library', 'countries', file), 'utf8')) as {
    id: string;
    zones: { k: string }[];
  };
  const iso3 = json.zones[0]?.k?.slice(0, 3) ?? json.id;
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
    expect(manifest.flags.filter((entry) => entry.licence.startsWith('CC-BY')).length).toBe(586);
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
      } else {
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
  }, 60_000);


  it('holds exactly the manifest, sources, provenance note, builder and rasters; the data stays compact', () => {
    const files = readdirSync(catalogueDir).sort();
    expect(files).toStrictEqual(
      ['PROVENANCE.md', 'build-catalogue.mjs', 'manifest.json', 'names-en.json', 'sources.json', ...manifest.flags.map((e) => e.file)].sort(),
    );
    expect(manifest.flags.every((e) => existsSync(join(catalogueDir, e.file)))).toBe(true);
    expect(readFileSync(join(catalogueDir, 'PROVENANCE.md'), 'utf8')).toContain('flags-regions');
    const totalBytes = manifest.flags.reduce((sum, e) => sum + statSync(join(catalogueDir, e.file)).size, 0);
    expect(totalBytes).toBeLessThan(2.5 * 1024 * 1024);
  });
  it('pins the per-country totals table and checks every new country matches at least one library zone or region', () => {
    const totals: Readonly<Record<string, number>> = {
    ABW: 1,
    AIA: 1,
    ALA: 1,
    ALB: 10,
    ARE: 3,
    ARG: 24,
    ARM: 1,
    AUS: 8,
    AUT: 9,
    AZE: 1,
    BEL: 3,
    BIH: 9,
    BLR: 5,
    BOL: 9,
    BRA: 27,
    BWA: 2,
    CAN: 13,
    CHE: 26,
    CHL: 14,
    COD: 1,
    COL: 33,
    CPV: 11,
    CRI: 6,
    CUW: 1,
    CYM: 1,
    CZE: 14,
    DEU: 16,
    DOM: 1,
    ECU: 23,
    EGY: 21,
    ESP: 62,
    EST: 14,
    ETH: 10,
    FIN: 15,
    FLK: 1,
    FRA: 14,
    FRO: 1,
    FSM: 3,
    GAB: 1,
    GBR: 3,
    GEO: 2,
    GGY: 1,
    GHA: 2,
    GIB: 1,
    GMB: 1,
    GNB: 1,
    GRL: 1,
    GTM: 16,
    HKG: 1,
    HND: 9,
    HRV: 18,
    HUN: 41,
    IDN: 28,
    IMN: 1,
    IND: 1,
    ITA: 20,
    JEY: 1,
    JPN: 44,
    KAZ: 2,
    KGZ: 7,
    LBR: 15,
    LIE: 11,
    LKA: 5,
    LTU: 6,
    LVA: 11,
    MAC: 1,
    MDA: 30,
    MEX: 32,
    MKD: 64,
    MLT: 63,
    MMR: 13,
    MNE: 16,
    MNG: 20,
    MOZ: 4,
    MSR: 1,
    MUS: 1,
    MYS: 16,
    NCL: 1,
    NGA: 9,
    NIC: 14,
    NLD: 15,
    NOR: 10,
    NZL: 3,
    PAK: 5,
    PAN: 9,
    PER: 25,
    PHL: 52,
    PLW: 15,
    PNG: 18,
    POL: 16,
    PRI: 1,
    PRT: 2,
    PRY: 18,
    ROU: 9,
    RUS: 85,
    SDN: 5,
    SDS: 9,
    SGS: 1,
    SLB: 10,
    SLV: 11,
    SMR: 9,
    SUR: 1,
    SVK: 8,
    SVN: 9,
    SWE: 14,
    TCA: 1,
    THA: 64,
    TTO: 2,
    UKR: 25,
    UMI: 1,
    URY: 17,
    USA: 51,
    UZB: 1,
    VEN: 25,
    VIR: 1,
    VUT: 6,
    ZAF: 2,
    };
    const actual: Record<string, number> = {};
    for (const entry of manifest.flags) actual[entry.country] = (actual[entry.country] ?? 0) + 1;
    expect(actual).toStrictEqual(totals);
    expect(manifest.count).toBe(1506);
    expect(manifest.omitted).toHaveLength(143);
    expect(manifest.flags.filter((entry) => entry.attributionRequested === true && entry.licence === 'Public domain')).toHaveLength(1);

    const original = new Set(["ABW","AIA","ALA","ARG","AUS","AUT","BEL","BRA","CAN","CHE","CHL","COL","CUW","CYM","DEU","ESP","FLK","FRA","FRO","GBR","GGY","GIB","GRL","HKG","IMN","ITA","JEY","JPN","MAC","MEX","MSR","NCL","NLD","PER","POL","PRI","PRT","RUS","SGS","TCA","UKR","USA","VEN","VIR"]);
    const newCountries = Object.keys(totals).filter((country) => !original.has(country));
    expect(newCountries).toHaveLength(73);
    const namesByIso3 = new Map<string, Set<string>>();
    for (const file of readdirSync(join(root, 'apps', 'web', 'public', 'library', 'countries'))) {
      const json = JSON.parse(readFileSync(join(root, 'apps', 'web', 'public', 'library', 'countries', file), 'utf8')) as {
        id: string;
        zones: { k: string; n: string; r?: string }[];
      };
      const iso3 = json.zones[0]?.k?.slice(0, 3) ?? json.id;
      const names = new Set<string>();
      for (const zone of json.zones) {
        names.add(zone.n);
        if (zone.r !== undefined) names.add(zone.r);
      }
      namesByIso3.set(iso3, names);
    }
    for (const country of newCountries) {
      const list = manifest.flags.filter((entry) => entry.country === country);
      expect(list.length, country).toBeGreaterThan(0);
      const keys = zoneKeys.get(country);
      const names = namesByIso3.get(country);
      expect(keys, country).toBeDefined();
      expect(names, country).toBeDefined();
      const matches = list.filter(
        (entry) => (entry.zoneCode !== undefined && keys!.has(entry.zoneCode)) || names!.has(entry.name) || names!.has(entry.nameLocal),
      );
      expect(matches.length, country).toBeGreaterThan(0);
    }
  });

  it('keeps ambiguous and rejected Wikidata rows in the omitted list, never the catalogue', () => {
    for (const name of ['Ajman', 'Dub\u00e1i']) {
      expect(manifest.flags.some((entry) => entry.name === name), name).toBe(false);
      expect(manifest.omitted.some((entry) => entry.name === name && /ambiguous/i.test(entry.reason)), name).toBe(true);
    }
    for (const country of ['DNK', 'KOR', 'TWN', 'BHR']) {
      expect(manifest.flags.some((entry) => entry.country === country), country).toBe(false);
      expect(manifest.omitted.some((entry) => entry.country === country), country).toBe(true);
    }
    for (const file of ['Flag of Gombe State.svg', 'Flag of Borno State.svg', 'Kano State flag official.png', 'Niger state flag.png', 'Beni Suef Governorate New Flag.svg', 'Flag Sal Cape Verde.png', 'Flag of Sarangani.png']) {
      expect(manifest.flags.some((entry) => entry.sourceFile.endsWith(file)), file).toBe(false);
    }
  });

});
