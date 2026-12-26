// The built-in flag catalogues as data for the two places that need them (spec 052 FR-979, FR-982; spec 051 FR-931): the digests of
// every cell for the server, and the cells themselves for the viewer, both written as TypeScript (the viewer's build emits no `.png`
// or `.json`). Pure: manifest texts and PNG bytes come in, the two file texts come out. Regenerate with `npm run flag-catalogue -w @mbrg/build-map`.
import { deflateSync } from 'node:zlib';
import { sha256Hex } from '../importer/sha256';
import { pngRgbaCodec } from '../io/png-codec';

/** The committed catalogue folders under `data/`, in the order of the output, and the prefix of their ids. */
export const CATALOGUE_FOLDERS = [
  { folder: 'flags', group: 'world' },
  { folder: 'flags-1815', group: '1815' },
] as const;

export interface CatalogueInput {
  readonly group: 'world' | '1815';
  /** The text of the folder's `manifest.json`. */
  readonly manifest: string;
  /** The bytes of a PNG of the folder by its file name. */
  readonly png: (file: string) => Uint8Array;
}

interface ManifestFlag {
  readonly key: string;
  readonly name: string;
  readonly file: string;
  readonly source: string;
  readonly licence: string;
  readonly attribution: string;
}

const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const LICENCES: Readonly<Record<string, 'PD' | 'CC0'>> = { 'Public domain': 'PD', CC0: 'CC0', 'CC0 (own work)': 'CC0' };

export const DIGESTS_PATH = 'packages/shared/src/flag-catalogue-digests.ts';
export const DATA_PATH = 'apps/web/src/core/flag-catalogue-data.ts';
export const REGIONS_FOLDER = 'flags-regions';
export const REGIONS_DATA_PATH = 'apps/web/src/core/flag-catalogue-regions-data.ts';
export const REGIONS_COUNTRIES_PATH = 'apps/web/src/core/flag-catalogue-regions-countries.ts';

const HEADER = '// GENERATED from tools/build-map/data/flags and flags-1815 by `npm run flag-catalogue -w @mbrg/build-map`. Do not edit.\n';
const REGIONS_HEADER = '// GENERATED from tools/build-map/data/flags-regions by `npm run flag-catalogue -w @mbrg/build-map`. Do not edit.\n';

/** A TypeScript literal of a value, in plain ASCII. */
const literal = (value: unknown): string => JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function generateFlagCatalogue(inputs: readonly CatalogueInput[]): { readonly digests: string; readonly data: string } {
  const cells: Record<'PD' | 'CC0', Set<string>> = { PD: new Set(), CC0: new Set() };
  const rows: string[] = [];
  for (const input of inputs) {
    const manifest = JSON.parse(input.manifest) as { flags: ManifestFlag[] };
    for (const flag of manifest.flags) {
      const licence = LICENCES[flag.licence];
      if (licence === undefined) throw new Error(`${flag.key}: licence "${flag.licence}" is not public domain or CC0`);
      const bytes = input.png(flag.file);
      const decoded = pngRgbaCodec.decode(bytes);
      if (!decoded.ok || decoded.value.width !== 64 || decoded.value.height !== 42) throw new Error(`${flag.key}: not a 64 x 42 PNG`);
      cells[licence].add(sha256Hex(decoded.value.rgba));
      rows.push(
        `  ${literal({
          id: `${input.group}:${flag.key}`,
          group: input.group,
          name: flag.name,
          licence,
          ...(licence === 'CC0' ? { licenceUrl: CC0_URL } : {}),
          ...(flag.source.startsWith('https://') ? { sourceUrl: flag.source } : {}),
          author: flag.attribution.slice(0, 200).trim(),
          png: Buffer.from(bytes).toString('base64'),
        })},\n`,
      );
    }
  }
  const list = (name: string, set: Set<string>): string => `const ${name}: ReadonlySet<string> = new Set([\n${[...set].sort().map((d) => `  '${d}',\n`).join('')}]);\n`;
  const digests =
    `${HEADER}// The SHA-256 of the raw RGBA bytes of every catalogue cell, by licence (spec 051 FR-931).\n` +
    `import type { FlagLicence } from './flag-provenance';\n\n` +
    `${list('PD', cells.PD)}\n${list('CC0', cells.CC0)}\n` +
    `/** Whether a built-in catalogue holds a flag with these cell bytes under this licence. */\n` +
    `export const isCatalogueFlag = (cellSha256: string, licence: FlagLicence): boolean => (licence === 'PD' ? PD : CC0).has(cellSha256);\n`;
  const data =
    `${HEADER}// The catalogue cells for the flag picker (a lazy chunk, see \`flag-catalogue.ts\`): each one is its committed PNG in base64, read\n` +
    `// with the shared decoder so that the pixels, and so the digest the server checks, are exactly the catalogue's.\n` +
    `import type { FlagLicence } from '@mbrg/shared';\n\n` +
    `export interface CatalogueFlag {\n  readonly id: string;\n  readonly group: 'world' | '1815';\n  readonly name: string;\n  readonly licence: FlagLicence;\n` +
    `  readonly licenceUrl?: string;\n  readonly sourceUrl?: string;\n  readonly author: string;\n  readonly png: string;\n}\n\n` +
    `export const CATALOGUE_FLAGS: readonly CatalogueFlag[] = [\n${rows.join('')}];\n`;
  return { digests, data };
}

export interface RegionalCatalogueInput {
  /** The text of `tools/build-map/data/flags-regions/manifest.json`. */
  readonly manifest: string;
  /** The bytes of a PNG of the regional catalogue by its file name. */
  readonly png: (file: string) => Uint8Array;
}

interface RegionalManifestFlag extends ManifestFlag {
  readonly id: string;
  readonly country: string;
  readonly countryName?: string;
  readonly nameLocal: string;
  readonly sourceFile: string;
  readonly zoneCode?: string;
}

export interface GeneratedRegionalCatalogue {
  /** `apps/web/src/core/flag-catalogue-regions-data.ts`: the regional cells of the flag picker, a separate lazy chunk. */
  readonly data: string;
  /** `apps/web/src/core/flag-catalogue-regions-countries.ts`: the small list of countries with regional flags. */
  readonly countriesData: string;
  /** The SHA-256 of the raw RGBA bytes of every regional catalogue cell, by licence. */
  readonly cells: Readonly<Record<'PD' | 'CC0', readonly string[]>>;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const pngChunk = (type: string, data: Uint8Array): Buffer => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** Indexed-colour PNG (colour type 3) of a 64 x 42 RGBA cell whose palette has at most 256 colours. */
function encodeIndexedPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const palette = new Map<number, number>();
  const colors: number[][] = [];
  const indices = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) {
    const i = p * 4;
    const key = (rgba[i]! << 24) | (rgba[i + 1]! << 16) | (rgba[i + 2]! << 8) | rgba[i + 3]!;
    let index = palette.get(key);
    if (index === undefined) {
      index = colors.length;
      if (index > 255) throw new Error('regional cell has more than 256 colours');
      palette.set(key, index);
      colors.push([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!]);
    }
    indices[p] = index;
  }
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 3, 0, 0, 0], 8);
  const plte = Buffer.alloc(colors.length * 3);
  const trns = Buffer.alloc(colors.length);
  for (let i = 0; i < colors.length; i++) {
    plte[i * 3] = colors[i]![0]!;
    plte[i * 3 + 1] = colors[i]![1]!;
    plte[i * 3 + 2] = colors[i]![2]!;
    trns[i] = colors[i]![3]!;
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', plte),
    pngChunk('tRNS', trns),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Builds the regional catalogue data (a separate lazy viewer file) and the cell digests for the server. */
export function generateRegionalFlagCatalogue(input: RegionalCatalogueInput): GeneratedRegionalCatalogue {
  const manifest = JSON.parse(input.manifest) as { flags: RegionalManifestFlag[] };
  const cells: Record<'PD' | 'CC0', Set<string>> = { PD: new Set(), CC0: new Set() };
  const countryNames: Record<string, string> = {};
  const rows: (readonly [string, string | null, string, string, 0 | 1, string, string, string])[] = [];
  for (const flag of manifest.flags) {
    const licence = LICENCES[flag.licence];
    if (licence === undefined) throw new Error(`${flag.key}: licence "${flag.licence}" is not public domain or CC0`);
    const bytes = input.png(flag.file);
    const decoded = pngRgbaCodec.decode(bytes);
    if (!decoded.ok || decoded.value.width !== 64 || decoded.value.height !== 42) throw new Error(`${flag.key}: not a 64 x 42 PNG`);
    if (flag.key.length < 5 || flag.key[3] !== '-' || flag.key.slice(0, 3).toUpperCase() !== flag.country) {
      throw new Error(`${flag.key}: key must start with the ISO3 country code and a hyphen`);
    }
    if (flag.id !== `region:${flag.key.slice(0, 3)}:${flag.key.slice(4)}`) throw new Error(`${flag.key}: id must be region:<iso3>:<slug>`);
    if (flag.countryName !== undefined && countryNames[flag.country] === undefined) countryNames[flag.country] = flag.countryName;
    cells[licence].add(sha256Hex(decoded.value.rgba));
    rows.push([
      flag.key,
      flag.zoneCode ?? null,
      flag.name,
      flag.nameLocal,
      licence === 'CC0' ? 1 : 0,
      flag.sourceFile.replace(/^File:/, ''),
      flag.attribution.slice(0, 200).trim(),
      Buffer.from(encodeIndexedPng(decoded.value.width, decoded.value.height, decoded.value.rgba)).toString('base64'),
    ]);
  }
  for (const flag of manifest.flags) if (countryNames[flag.country] === undefined) countryNames[flag.country] = flag.country;
  const sortedCountries = Object.fromEntries(Object.entries(countryNames).sort(([a], [b]) => a.localeCompare(b)));
  const countriesData =
    `${REGIONS_HEADER}// ISO 3166-1 alpha-3 codes and Spanish names of the countries/territories with regional flags: lets the app\n` +
    `// skip downloading the regional chunk for maps whose countries have none (spec 052 T4.9).\n` +
    `export const REGIONAL_FLAG_COUNTRIES: Readonly<Record<string, string>> = ${literal(sortedCountries)};\n`;
  const data =
    `${REGIONS_HEADER}// The regional catalogue cells for the flag picker: each one is its committed PNG in base64, decoded with the shared decoder\n` +
    `// so that the pixels, and so the digest the server checks, are exactly the catalogue's. Rows are compact to keep this lazy\n` +
    `// chunk under 600 KB uncompressed: [key, zoneCode, name, nameLocal, cc0, commonsFile, author, png].\n` +
    `import type { FlagLicence } from '@mbrg/shared';\n\n` +
    `export interface RegionalCatalogueFlag {\n  readonly id: string;\n  readonly group: 'region';\n  readonly country: string;\n` +
    `  readonly zoneCode?: string;\n  readonly name: string;\n  readonly nameLocal: string;\n  readonly licence: FlagLicence;\n` +
    `  readonly licenceUrl?: string;\n  readonly sourceUrl?: string;\n  readonly author: string;\n  readonly png: string;\n}\n\n` +
    `const CC0_URL = '${CC0_URL}';\n` +
    `type Row = readonly [string, string | null, string, string, 0 | 1, string, string, string];\n` +
    `const ROWS: readonly Row[] = ${literal(rows)};\n` +
    `export const REGIONAL_CATALOGUE_FLAGS: readonly RegionalCatalogueFlag[] = ROWS.map(([key, zoneCode, name, nameLocal, cc0, file, author, png]) => ({\n` +
    `  id: \`region:\${key.slice(0, 3)}:\${key.slice(4)}\`,\n` +
    `  group: 'region',\n` +
    `  country: key.slice(0, 3).toUpperCase(),\n` +
    `  ...(zoneCode === null ? {} : { zoneCode }),\n` +
    `  name,\n  nameLocal,\n` +
    `  licence: cc0 === 1 ? 'CC0' : 'PD',\n` +
    `  ...(cc0 === 1 ? { licenceUrl: CC0_URL } : {}),\n` +
    `  sourceUrl: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(file.replace(/ /g, '_')),\n` +
    `  author,\n  png,\n}));\n`;
  return {
    data,
    countriesData,
    cells: { PD: [...cells.PD].sort(), CC0: [...cells.CC0].sort() },
  };
}

const EXPORT_MARKER = '/** Whether a built-in catalogue holds a flag with these cell bytes under this licence. */';

/**
 * Adds the regional digests to the existing generated digest file: the world and 1815 blocks stay byte for byte as they
 * were, then the regional sets and the combined `isCatalogueFlag` are appended.
 */
export function withRegionalDigests(baseDigests: string, regional: GeneratedRegionalCatalogue): string {
  const at = baseDigests.indexOf(EXPORT_MARKER);
  if (at < 0) throw new Error('unexpected digest file: export marker not found');
  const list = (name: string, set: readonly string[]): string =>
    `const ${name}: ReadonlySet<string> = new Set([\n${set.map((d) => `  '${d}',\n`).join('')}]);\n`;
  const prefix = baseDigests.slice(0, at);
  return (
    prefix +
    `// Regional catalogue cells (tools/build-map/data/flags-regions).\n` +
    `${list('REGIONAL_PD', regional.cells.PD)}${list('REGIONAL_CC0', regional.cells.CC0)}\n` +
    `${EXPORT_MARKER}\n` +
    `export const isCatalogueFlag = (cellSha256: string, licence: FlagLicence): boolean =>\n` +
    `  (licence === 'PD' ? PD : CC0).has(cellSha256) || (licence === 'PD' ? REGIONAL_PD : REGIONAL_CC0).has(cellSha256);\n`
  );
}
