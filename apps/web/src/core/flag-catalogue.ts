// The built-in flag catalogues (spec 052 FR-979): loaded only when the flag picker asks, so the viewer's main chunk does not carry them.
import type { CatalogueFlag as GeneratedCatalogueFlagData } from './flag-catalogue-data';
import { REGIONAL_FLAG_COUNTRIES } from './flag-catalogue-regions-countries';
import type { RegionalCatalogueFlag, RegionalCatalogueModule } from './flag-catalogue-regions-types';
import { regionalFlagsFromModule } from './flag-catalogue-regions-types';
import { FLAG_CATALOGUE_ALIASES } from './flag-aliases';

export type { RegionalCatalogueFlag, RegionalCatalogueModule };

/** Whether this ISO 3166-1 alpha-3 country/territory has regional flags in the catalogue. */
export const hasRegionalFlagCountry = (country: string): boolean => Object.hasOwn(REGIONAL_FLAG_COUNTRIES, country);

/** Spanish display name of a country/territory with regional flags (falls back to the code). */
export const regionalFlagCountryName = (country: string): string => REGIONAL_FLAG_COUNTRIES[country] ?? country;

/** Countries/territories with regional flags, sorted by Spanish name, for the picker's country filter. */
export const regionalFlagCountries = (): readonly { readonly code: string; readonly name: string }[] =>
  Object.entries(REGIONAL_FLAG_COUNTRIES)
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code));

export interface RegionalCatalogueOutcome {
  readonly flags: readonly RegionalCatalogueFlag[];
  readonly failed: readonly string[];
}

/** One catalogue entry: the world and 1815 catalogues, or a regional flag (`group: 'region'`). */
export type CatalogueFlagData = Omit<GeneratedCatalogueFlagData, 'group'> & {
  readonly group: 'world' | '1815' | 'region';
  readonly country?: string;
  readonly zoneCode?: string;
  readonly nameLocal?: string;
};
export type CatalogueFlag = CatalogueFlagData & { readonly aliases?: readonly string[] };

export const loadFlagCatalogue = async (): Promise<readonly CatalogueFlag[]> => {
  const flags = (await import('./flag-catalogue-data')).CATALOGUE_FLAGS;
  return flags.map((flag) => {
    const aliases = FLAG_CATALOGUE_ALIASES[flag.id];
    return aliases === undefined ? flag : { ...flag, aliases };
  });
};

// Regional catalogue cells are stored as indexed-colour PNGs (compact lazy chunk) and expanded here to the 64 x 42 RGBA
// PNGs the shared decoder and the catalogue provenance rules expect. Only IHDR, PLTE, tRNS, IDAT and IEND are read.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function joinBytes(parts: readonly Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

async function streamThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value as Uint8Array;
    length += part.length;
    parts.push(part);
  }
  return joinBytes(parts, length);
}

const inflate = (bytes: Uint8Array): Promise<Uint8Array> => streamThrough(bytes, new DecompressionStream('deflate'));
const deflate = (bytes: Uint8Array): Promise<Uint8Array> => streamThrough(bytes, new CompressionStream('deflate'));

/** Reads the indexed PNG cell and returns the same 10,752 RGBA bytes as a colour-type-6 PNG (64 x 42). */
async function expandIndexedPng(base64: string): Promise<string> {
  const bytes = base64ToBytes(base64);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || signature.some((b, i) => bytes[i] !== b)) throw new Error('invalid indexed PNG');
  let width = 0;
  let height = 0;
  let palette: number[][] = [];
  let alpha: number[] = [];
  const idats: Uint8Array[] = [];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = u32(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4]!, bytes[pos + 5]!, bytes[pos + 6]!, bytes[pos + 7]!);
    const data = bytes.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length;
    if (type === 'IHDR') {
      width = u32(data, 0);
      height = u32(data, 4);
      if (data[8] !== 8 || data[9] !== 3 || data[12] !== 0) throw new Error('invalid indexed PNG header');
    } else if (type === 'PLTE') {
      for (let i = 0; i + 2 < data.length; i += 3) palette.push([data[i]!, data[i + 1]!, data[i + 2]!]);
    } else if (type === 'tRNS') {
      alpha = [...data];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (width !== 64 || height !== 42 || palette.length === 0 || idats.length === 0) throw new Error('unexpected indexed PNG cell');
  const raw = await inflate(joinBytes(idats, idats.reduce((sum, part) => sum + part.length, 0)));
  const rowBytes = width + 1;
  if (raw.length !== rowBytes * height) throw new Error('unexpected indexed PNG data');
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    if (raw[y * rowBytes] !== 0) throw new Error('unsupported indexed PNG filter');
    for (let x = 0; x < width; x++) {
      const index = raw[y * rowBytes + 1 + x]!;
      const colour = palette[index] ?? [0, 0, 0];
      const at = (y * width + x) * 4;
      rgba[at] = colour[0]!;
      rgba[at + 1] = colour[1]!;
      rgba[at + 2] = colour[2]!;
      rgba[at + 3] = alpha[index] ?? 255;
    }
  }
  const stride = width * 4;
  const scanlines = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) scanlines.set(rgba.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  header.set([8, 6, 0, 0, 0], 8);
  const data = await deflate(scanlines);
  const parts = [new Uint8Array(signature), chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', new Uint8Array(0))];
  return bytesToBase64(joinBytes(parts, parts.reduce((sum, part) => sum + part.length, 0)));
}

type RegionalLoaders = typeof import('./flag-catalogue-regions-loaders');
let regionalLoadersPromise: Promise<RegionalLoaders> | undefined;
const regionalLoaders = (): Promise<RegionalLoaders> => {
  if (regionalLoadersPromise === undefined) {
    const pending = import('./flag-catalogue-regions-loaders');
    regionalLoadersPromise = pending;
    void pending.catch(() => {
      if (regionalLoadersPromise === pending) regionalLoadersPromise = undefined;
    });
  }
  return regionalLoadersPromise;
};

const regionalCountryCache = new Map<string, Promise<readonly RegionalCatalogueFlag[]>>();

async function expandCountryModule(module: RegionalCatalogueModule): Promise<readonly RegionalCatalogueFlag[]> {
  const flags = regionalFlagsFromModule(module);
  const out: RegionalCatalogueFlag[] = new Array(flags.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= flags.length) return;
      const flag = flags[index]!;
      out[index] = { ...flag, png: await expandIndexedPng(flag.png) };
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out;
}

/**
 * One country's regional flags in its own lazy chunk. Success is cached; a failure is forgotten so the next call retries.
 * Unknown codes load nothing; other countries are independent.
 */
export const loadRegionalFlagCountry = (country: string): Promise<readonly RegionalCatalogueFlag[]> => {
  const code = country.toUpperCase();
  if (!hasRegionalFlagCountry(code)) return Promise.resolve([]);
  let pending = regionalCountryCache.get(code);
  if (pending === undefined) {
    pending = regionalLoaders().then(async ({ REGIONAL_FLAG_LOADERS }) => {
      const load = REGIONAL_FLAG_LOADERS[code];
      if (load === undefined) throw new Error(`unknown regional flag country: ${code}`);
      return expandCountryModule(await load());
    });
    regionalCountryCache.set(code, pending);
    void pending.catch(() => {
      if (regionalCountryCache.get(code) === pending) regionalCountryCache.delete(code);
    });
  }
  return pending;
};

/**
 * Loads several countries independently: a failed country appears in `failed` and never blocks the others. Calling it
 * again retries only the countries whose earlier load was not cached.
 */
export const loadRegionalFlagCountries = async (countries: readonly string[]): Promise<RegionalCatalogueOutcome> => {
  const codes = [...new Set(countries.map((country) => country.toUpperCase()).filter((country) => hasRegionalFlagCountry(country)))];
  const results = await Promise.all(
    codes.map(async (code) => {
      try {
        return { code, flags: await loadRegionalFlagCountry(code), failed: false };
      } catch {
        return { code, flags: [] as readonly RegionalCatalogueFlag[], failed: true };
      }
    }),
  );
  return {
    flags: results.flatMap((result) => result.flags),
    failed: results.filter((result) => result.failed).map((result) => result.code),
  };
};

/**
 * Regional catalogue (spec 052 T4.9): every country lazily, or only the requested ISO3 countries. With a country list
 * the promise rejects if any requested country failed (use loadRegionalFlagCountries for partial failures).
 */
export const loadRegionalFlagCatalogue = async (countries?: readonly string[]): Promise<readonly RegionalCatalogueFlag[]> => {
  const codes = countries === undefined ? Object.keys(REGIONAL_FLAG_COUNTRIES) : countries;
  const outcome = await loadRegionalFlagCountries(codes);
  if (outcome.failed.length > 0) throw new Error(`regional flags failed: ${outcome.failed.join(', ')}`);
  return outcome.flags;
};
