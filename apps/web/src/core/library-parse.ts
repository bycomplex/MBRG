// Spec 052 map library: the parsing pieces shared by the country, region and historical readers. `prefix` starts the
// error path, so each reader keeps its own messages. No DOM, no I/O, no clock and no randomness.
import { isValidName } from '@mbrg/shared';
import type { Filter, InsetEntry } from '@mbrg/build-map/importer';
import type { ImportParams, ImportTiling } from './import-curation';
import type { LibraryPoint, LibraryPolygon, LibraryRead, LibrarySea } from './map-library';

type Rec = Record<string, unknown>;

export const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
export const own = (value: Rec, key: string): unknown => (Object.hasOwn(value, key) ? value[key] : undefined);
export const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
export const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const fail = <T>(error: string): LibraryRead<T> => ({ ok: false, error });

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const REVERSE: Record<string, number> = Object.fromEntries([...ALPHABET].map((ch, i) => [ch, i]));

interface GridPoint {
  x: number;
  y: number;
}

/** Decodes a delta-encoded base64url varint ring to integer grid points; null when malformed. */
export function decodeRing(text: string): GridPoint[] | null {
  if (text === '' || text.length % 4 === 1) return null;
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    const values: number[] = [];
    for (const ch of chunk) {
      const value = REVERSE[ch];
      if (value === undefined) return null;
      values.push(value);
    }
    const a = values[0]!;
    const b = values[1] ?? 0;
    const c = values[2] ?? 0;
    const d = values[3] ?? 0;
    bytes.push((a << 2) | (b >> 4));
    if (values.length >= 3) bytes.push(((b & 15) << 4) | (c >> 2));
    if (values.length === 4) bytes.push(((c & 3) << 6) | d);
  }
  const numbers: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    let value = 0;
    let scale = 1;
    let closed = false;
    while (i < bytes.length) {
      const byte = bytes[i++]!;
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) {
        closed = true;
        break;
      }
      scale *= 0x80;
      if (scale > 2 ** 42) return null;
    }
    if (!closed) return null;
    numbers.push(value % 2 === 0 ? value / 2 : -(value + 1) / 2);
  }
  if (numbers.length < 6 || numbers.length % 2 !== 0) return null;
  const points: GridPoint[] = [{ x: numbers[0]!, y: numbers[1]! }];
  let px = numbers[0]!;
  let py = numbers[1]!;
  for (let k = 2; k < numbers.length; k += 2) {
    px += numbers[k]!;
    py += numbers[k + 1]!;
    if (!Number.isSafeInteger(px) || !Number.isSafeInteger(py)) return null;
    points.push({ x: px, y: py });
  }
  return points.length >= 3 ? points : null;
}

export function ringToDegrees(points: readonly GridPoint[], grid: number): LibraryPoint[] | null {
  const out: LibraryPoint[] = [];
  for (const point of points) {
    const lon = point.x * grid;
    const lat = point.y * grid;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
    out.push([lon, lat]);
  }
  const first = out[0]!;
  const last = out[out.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
  return out;
}

export function decodeJsonBytes(bytes: Uint8Array): LibraryRead<unknown> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('not-utf8');
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return fail('not-json');
  }
}

function parseSelect(value: unknown, path: string): LibraryRead<Filter> {
  if (!isRec(value)) return fail(path);
  if (Object.hasOwn(value, 'bbox')) {
    const bbox = own(value, 'bbox');
    const mode = own(value, 'mode');
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(isNum)) return fail(`${path}.bbox`);
    if (mode !== 'within' && mode !== 'intersects') return fail(`${path}.mode`);
    if (Object.keys(value).some((k) => k !== 'bbox' && k !== 'mode')) return fail(path);
    return { ok: true, value: { bbox: [bbox[0] as number, bbox[1] as number, bbox[2] as number, bbox[3] as number], mode } };
  }
  const property = own(value, 'property');
  if (typeof property !== 'string' || property === '') return fail(`${path}.property`);
  const ops = ['eq', 'in', 'gte', 'lte'].filter((op) => Object.hasOwn(value, op));
  if (ops.length !== 1) return fail(path);
  if (Object.keys(value).some((k) => k !== 'property' && k !== ops[0])) return fail(path);
  const op = ops[0]!;
  const operand = own(value, op);
  const usable = (v: unknown): boolean => typeof v === 'string' || isInt(v);
  if (op === 'in') {
    if (!Array.isArray(operand) || !operand.every(usable)) return fail(`${path}.in`);
    return { ok: true, value: { property, in: [...operand] as (string | number)[] } };
  }
  if (!usable(operand)) return fail(`${path}.${op}`);
  if (op === 'eq') return { ok: true, value: { property, eq: operand as string | number } };
  if (op === 'gte') return { ok: true, value: { property, gte: operand as string | number } };
  return { ok: true, value: { property, lte: operand as string | number } };
}

export function parseInset(value: unknown, path: string): LibraryRead<InsetEntry> {
  if (!isRec(value)) return fail(path);
  for (const key of Object.keys(value)) if (key !== 'select' && key !== 'at' && key !== 'sea' && key !== 'scale') return fail(`${path}.${key}`);
  const selectRaw = own(value, 'select');
  if (!Array.isArray(selectRaw)) return fail(`${path}.select`);
  const select: Filter[] = [];
  for (let i = 0; i < selectRaw.length; i++) {
    const parsed = parseSelect(selectRaw[i], `${path}.select[${i}]`);
    if (!parsed.ok) return parsed;
    select.push(parsed.value);
  }
  const at = own(value, 'at');
  if (!Array.isArray(at) || at.length !== 2 || !isInt(at[0]) || !isInt(at[1])) return fail(`${path}.at`);
  const sea = own(value, 'sea');
  if (Object.hasOwn(value, 'sea') && typeof sea !== 'string') return fail(`${path}.sea`);
  const scale = own(value, 'scale');
  if (Object.hasOwn(value, 'scale') && (!isNum(scale) || scale <= 0 || scale > 1)) return fail(`${path}.scale`);
  return {
    ok: true,
    value: {
      select,
      at: [at[0], at[1]],
      ...(typeof sea === 'string' ? { sea } : {}),
      ...(typeof scale === 'number' ? { scale } : {}),
    },
  };
}

function parseTiling(value: unknown, prefix: string): LibraryRead<ImportTiling> {
  if (!isRec(value)) return fail(`${prefix}.params.tiling`);
  const allowed = ['targetTiles', 'tileKm', 'openTileKm', 'farTileKm', 'coastBandKm', 'reachKm', 'maxTiles', 'zones'];
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return fail(`${prefix}.params.tiling.${key}`);
  const out: ImportTiling = {};
  for (const key of ['targetTiles', 'maxTiles'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const n = own(value, key);
    if (!isInt(n) || n < 1 || n > 100_000) return fail(`${prefix}.params.tiling.${key}`);
    out[key] = n;
  }
  for (const key of ['tileKm', 'openTileKm', 'farTileKm', 'coastBandKm', 'reachKm'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const n = own(value, key);
    if (!isNum(n) || n <= 0) return fail(`${prefix}.params.tiling.${key}`);
    out[key] = n;
  }
  if (Object.hasOwn(value, 'zones')) {
    const zones = own(value, 'zones');
    if (!isRec(zones)) return fail(`${prefix}.params.tiling.zones`);
    const parsed: Record<string, number> = {};
    for (const name of Object.keys(zones)) {
      const n = zones[name];
      if (!isNum(n) || n < 0) return fail(`${prefix}.params.tiling.zones.${name}`);
      parsed[name] = n;
    }
    out.zones = parsed;
  }
  return { ok: true, value: out };
}

export function parseParams(value: unknown, prefix: string, options: { absorbContextSlivers?: boolean } = {}): LibraryRead<ImportParams> {
  if (!isRec(value)) return fail(`${prefix}.params`);
  const allowed = ['side', 'margin', 'minPieceSize', 'projection', 'gapFill', 'contextGap', 'exclaveReach', 'enclosedReach', 'tiling', 'crop'];
  if (options.absorbContextSlivers === true) allowed.push('absorbContextSlivers');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return fail(`${prefix}.params.${key}`);
  const side = own(value, 'side');
  const margin = own(value, 'margin');
  const minPieceSize = own(value, 'minPieceSize');
  const projection = own(value, 'projection');
  if (!isInt(side) || side < 64 || side > 4096) return fail(`${prefix}.params.side`);
  if (!isNum(margin) || margin < 0 || margin > 0.5) return fail(`${prefix}.params.margin`);
  if (!isInt(minPieceSize) || minPieceSize < 1 || minPieceSize > 10000) return fail(`${prefix}.params.minPieceSize`);
  if (projection !== 'laea' && projection !== 'equal-earth' && projection !== 'robinson') return fail(`${prefix}.params.projection`);
  const out: ImportParams = { side, margin, minPieceSize, projection };
  const gapFill = own(value, 'gapFill');
  if (Object.hasOwn(value, 'gapFill')) {
    if (!isInt(gapFill) || gapFill < 1 || gapFill > 10000) return fail(`${prefix}.params.gapFill`);
    out.gapFill = gapFill;
  }
  const contextGap = own(value, 'contextGap');
  if (Object.hasOwn(value, 'contextGap')) {
    if (!isInt(contextGap) || contextGap < 0 || contextGap > 16) return fail(`${prefix}.params.contextGap`);
    out.contextGap = contextGap;
  }
  const exclaveReach = own(value, 'exclaveReach');
  if (Object.hasOwn(value, 'exclaveReach')) {
    if (!isInt(exclaveReach) || exclaveReach < 0 || exclaveReach > 1024) return fail(`${prefix}.params.exclaveReach`);
    out.exclaveReach = exclaveReach;
  }
  const enclosedReach = own(value, 'enclosedReach');
  if (Object.hasOwn(value, 'enclosedReach')) {
    if (!isInt(enclosedReach) || enclosedReach < 0 || enclosedReach > 16384) return fail(`${prefix}.params.enclosedReach`);
    out.enclosedReach = enclosedReach;
  }
  if (Object.hasOwn(value, 'tiling')) {
    const rawTiling = own(value, 'tiling');
    if (rawTiling === false) out.tiling = false;
    else {
      const parsed = parseTiling(rawTiling, prefix);
      if (!parsed.ok) return parsed;
      out.tiling = parsed.value;
    }
  }
  if (Object.hasOwn(value, 'crop')) {
    const rawCrop = own(value, 'crop');
    if (!isRec(rawCrop)) return fail(`${prefix}.params.crop`);
    for (const key of Object.keys(rawCrop)) if (!['x', 'y', 'width', 'height'].includes(key)) return fail(`${prefix}.params.crop.${key}`);
    const x = own(rawCrop, 'x');
    const y = own(rawCrop, 'y');
    const width = own(rawCrop, 'width');
    const height = own(rawCrop, 'height');
    if (!isInt(x) || x < 0 || !isInt(width) || width < 1 || x + width > side) return fail(`${prefix}.params.crop`);
    if (!isInt(y) || y < 0 || !isInt(height) || height < 1 || y + height > side) return fail(`${prefix}.params.crop`);
    out.crop = { x, y, width, height };
  }
  if (options.absorbContextSlivers === true && Object.hasOwn(value, 'absorbContextSlivers')) {
    const absorb = own(value, 'absorbContextSlivers');
    if (typeof absorb !== 'boolean') return fail(`${prefix}.absorbContextSlivers`);
    out.absorbContextSlivers = absorb;
  }
  return { ok: true, value: out };
}

export function parseSeaList(value: unknown, path: string): LibraryRead<LibrarySea[]> {
  if (!Array.isArray(value)) return fail(path);
  const out: LibrarySea[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    const ipath = `${path}[${i}]`;
    if (!isRec(item)) return fail(ipath);
    for (const key of Object.keys(item)) if (!['name', 'nameEn', 'lon', 'lat'].includes(key)) return fail(`${ipath}.${key}`);
    const nameEn = parseOptionalName(item, 'nameEn', ipath);
    if (!nameEn.ok) return nameEn;
    const name = own(item, 'name');
    const lon = own(item, 'lon');
    const lat = own(item, 'lat');
    if (typeof name !== 'string' || !isValidName(name)) return fail(`${ipath}.name`);
    if (!isNum(lon) || lon < -180 || lon > 180) return fail(`${ipath}.lon`);
    if (!isNum(lat) || lat < -90 || lat > 90) return fail(`${ipath}.lat`);
    out.push({ name, ...(nameEn.value === undefined ? {} : { nameEn: nameEn.value }), lon, lat });
  }
  return { ok: true, value: out };
}

/** An optional name member (the English names of the library files): absent, or a valid name. */
export function parseOptionalName(item: Rec, key: string, path: string): LibraryRead<string | undefined> {
  if (!Object.hasOwn(item, key)) return { ok: true, value: undefined };
  const value = item[key];
  return isValidName(value) ? { ok: true, value } : fail(`${path}.${key}`);
}

/** The `exclude` list of a map file: distinct keys of its own zones. */
export function parseExclude(value: unknown, keys: ReadonlySet<string>, prefix: string): LibraryRead<string[]> {
  if (!Array.isArray(value)) return fail(`${prefix}.exclude`);
  const exclude: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const key: unknown = value[i];
    if (typeof key !== 'string' || !keys.has(key) || seen.has(key)) return fail(`${prefix}.exclude[${i}]`);
    seen.add(key);
    exclude.push(key);
  }
  return { ok: true, value: exclude };
}

/** Decodes the encoded `geometry` of a map file into its zones; every zone that is not excluded must get polygons. */
export function parseGeometry(
  geometryRaw: unknown,
  zones: { readonly key: string; polygons: LibraryPolygon[] }[],
  excludeSet: ReadonlySet<string>,
  grid: number,
  prefix: string,
): LibraryRead<null> {
  if (!Array.isArray(geometryRaw)) return fail(`${prefix}.geometry`);
  const seenZones = new Set<number>();
  for (let i = 0; i < geometryRaw.length; i++) {
    const path = `${prefix}.geometry[${i}]`;
    const entry: unknown = geometryRaw[i];
    if (!Array.isArray(entry) || entry.length !== 2) return fail(path);
    const zoneIndex = entry[0];
    const polygonsRaw = entry[1];
    if (!isInt(zoneIndex) || zoneIndex < 0 || zoneIndex >= zones.length || seenZones.has(zoneIndex) || !Array.isArray(polygonsRaw)) {
      return fail(path);
    }
    seenZones.add(zoneIndex);
    const polygons: LibraryPolygon[] = [];
    for (let p = 0; p < polygonsRaw.length; p++) {
      const polygon = polygonsRaw[p];
      const ppath = `${path}[1][${p}]`;
      if (!Array.isArray(polygon) || polygon.length === 0) return fail(ppath);
      const rings: LibraryPoint[][] = [];
      for (let r = 0; r < polygon.length; r++) {
        const ringText = polygon[r];
        if (typeof ringText !== 'string') return fail(`${ppath}[${r}]`);
        const points = decodeRing(ringText);
        if (points === null) return fail(`${ppath}[${r}]`);
        const ring = ringToDegrees(points, grid);
        if (ring === null) return fail(`${ppath}[${r}]`);
        rings.push(ring);
      }
      polygons.push({ outer: rings[0]!, holes: rings.slice(1) });
    }
    zones[zoneIndex]!.polygons = polygons;
  }
  for (let i = 0; i < zones.length; i++) {
    if (!excludeSet.has(zones[i]!.key) && zones[i]!.polygons.length === 0) return fail(`${prefix}.geometry[zone:${zones[i]!.key}]`);
  }
  return { ok: true, value: null };
}

export function parseInsets(value: unknown, prefix: string): LibraryRead<InsetEntry[]> {
  if (!Array.isArray(value)) return fail(`${prefix}.insets`);
  const insets: InsetEntry[] = [];
  for (let i = 0; i < value.length; i++) {
    const inset = parseInset(value[i], `${prefix}.insets[${i}]`);
    if (!inset.ok) return inset;
    insets.push(inset.value);
  }
  return { ok: true, value: insets };
}
