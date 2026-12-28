// Spec 052 map library: zone geometry helpers (extraction from Natural Earth admin-1, far-piece removal,
// wrapped bounding boxes and zone clusters). Pure and deterministic.

export type LonLat = [number, number];

export interface RawPolygon {
  outer: LonLat[];
  holes: LonLat[][];
}

/** One admin-1 zone before any reduction: key, Spanish name, optional region and raw polygons in degrees. */
export interface RawZone {
  key: string;
  name: string;
  /** English name of the source (`name_en`), when it has a usable one. */
  nameEn?: string;
  region?: string;
  /** Source `name` and `type_en` properties, kept to disambiguate repeated names. */
  sourceName?: string;
  typeEn?: string;
  polygons: RawPolygon[];
}

export interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

const MAX_NAME_CODE_POINTS = 80;

/** A valid display name: NFC, no control characters, trimmed, one to 80 code points. */
export function cleanName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  let text = raw.normalize('NFC');
  // Control characters (Cc), format (Cf), surrogates and private use are replaced by a space.
  text = text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (text === '') return fallback;
  const points = [...text];
  if (points.length > MAX_NAME_CODE_POINTS) text = points.slice(0, MAX_NAME_CODE_POINTS).join('').trim();
  return text === '' ? fallback : text;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRing(value: unknown): LonLat[] | null {
  if (!Array.isArray(value)) return null;
  const out: LonLat[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length < 2) return null;
    const lon = item[0];
    const lat = item[1];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    out.push([lon, lat]);
  }
  return out.length >= 4 ? out : null;
}

/** Reads one GeoJSON Polygon/MultiPolygon geometry into raw polygons; null when malformed. */
export function readGeometryPolygons(geometry: unknown): RawPolygon[] | null {
  if (!isObject(geometry) || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return null;
  return readGeometry(geometry);
}

function readGeometry(geometry: unknown): RawPolygon[] | null {
  if (!isObject(geometry)) return null;
  const type = geometry.type;
  const coordinates = geometry.coordinates;
  const parts = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' && Array.isArray(coordinates) ? coordinates : null;
  if (parts === null) return null;
  const polygons: RawPolygon[] = [];
  for (const part of parts) {
    if (!Array.isArray(part) || part.length === 0) return null;
    const outer = readRing(part[0]);
    if (outer === null) return null;
    const holes: LonLat[][] = [];
    for (let i = 1; i < part.length; i++) {
      const hole = readRing(part[i]);
      if (hole !== null) holes.push(hole);
    }
    polygons.push({ outer, holes });
  }
  return polygons;
}

function union(a: Bbox, b: Bbox): Bbox {
  return { west: Math.min(a.west, b.west), south: Math.min(a.south, b.south), east: Math.max(a.east, b.east), north: Math.max(a.north, b.north) };
}

/** Bounding box of a list of closed rings. */
export function bboxOfRings(rings: readonly (readonly LonLat[])[]): Bbox | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  return west > east ? null : { west, south, east, north };
}

export function polygonBbox(polygon: RawPolygon): Bbox | null {
  return bboxOfRings([polygon.outer, ...polygon.holes]);
}

export function bboxArea(bbox: Bbox): number {
  return Math.max(0, bbox.east - bbox.west) * Math.max(0, bbox.north - bbox.south);
}

/** Shortest distance between two boxes, wrapping longitude by 360 degrees. */
export function bboxGap(a: Bbox, b: Bbox): number {
  let dy = 0;
  if (a.north < b.south) dy = b.south - a.north;
  else if (b.north < a.south) dy = a.south - b.north;
  let dx = Infinity;
  for (const shift of [-360, 0, 360]) {
    const bw = b.west + shift;
    const be = b.east + shift;
    let gap = 0;
    if (a.east < bw) gap = bw - a.east;
    else if (be < a.west) gap = a.west - be;
    if (gap < dx) dx = gap;
  }
  return Math.hypot(dx, dy);
}

/** Distance in degrees between two points with longitudes wrapped into (-180, 180]. */
export function wrapLonDelta(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** Bounding box of a threshold cluster in a wrapped longitude frame; returns null when empty. */
export function bboxOf(polygons: readonly RawPolygon[]): Bbox | null {
  let box: Bbox | null = null;
  for (const polygon of polygons) {
    const b = polygonBbox(polygon);
    if (b === null) continue;
    box = box === null ? { ...b } : union(box, b);
  }
  return box;
}

/** One piece removed by `dropFarPieces`, identified by its index in the zone and its bounding box. */
export interface DroppedPiece {
  index: number;
  bbox: Bbox;
  area: number;
  gap: number;
}

/** Removes small pieces far from a zone's main piece (Easter Island in Valparaiso, far Aleutians, western Azores). */
export function dropFarPieces(polygons: readonly RawPolygon[]): { polygons: RawPolygon[]; dropped: number; pieces: DroppedPiece[] } {
  if (polygons.length <= 1) return { polygons: [...polygons], dropped: 0, pieces: [] };
  const boxes = polygons.map((p) => polygonBbox(p));
  let main = 0;
  let mainArea = -1;
  let totalArea = 0;
  for (let i = 0; i < polygons.length; i++) {
    const area = boxes[i] === null ? 0 : bboxArea(boxes[i]!);
    totalArea += area;
    if (area > mainArea) {
      mainArea = area;
      main = i;
    }
  }
  const mainBox = boxes[main] ?? null;
  if (mainBox === null || mainArea <= 0) return { polygons: [...polygons], dropped: 0, pieces: [] };
  const kept: RawPolygon[] = [];
  const pieces: DroppedPiece[] = [];
  for (let i = 0; i < polygons.length; i++) {
    const box = boxes[i] ?? null;
    if (i === main || box === null) {
      kept.push(polygons[i]!);
      continue;
    }
    const gap = bboxGap(mainBox, box);
    const area = bboxArea(box);
    if (gap > 5 && area < 0.1 * totalArea) {
      pieces.push({ index: i, bbox: box, area, gap });
      continue;
    }
    kept.push(polygons[i]!);
  }
  return { polygons: kept, dropped: pieces.length, pieces };
}

export interface ZoneCluster {
  indices: number[];
  area: number;
}

function boxesGap(a: readonly Bbox[], b: readonly Bbox[]): number {
  let best = Infinity;
  for (const ba of a) {
    for (const bb of b) {
      const gap = bboxGap(ba, bb);
      if (gap < best) best = gap;
      if (best === 0) return 0;
    }
  }
  return best;
}

function ringLandArea(ring: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

/** Sum of polygon land areas (square degrees, holes removed): islands do not inflate a cluster like a huge bbox. */
function zoneLandArea(zones: readonly { polygons: readonly RawPolygon[] }[]): number {
  let total = 0;
  for (const zone of zones) {
    for (const polygon of zone.polygons) {
      let area = ringLandArea(polygon.outer);
      for (const hole of polygon.holes) area -= ringLandArea(hole);
      if (area > 0) total += area;
    }
  }
  return total;
}

/**
 * Groups zones whose polygon boxes are within `threshold` degrees of each other and, when `merge` is given,
 * merges two large groups (`minSize` zones each) whose boxes are within `mergeThreshold` degrees (Malaysia's
 * peninsula and Borneo states stay one main map, while lone outlying islands stay as insets). `areaMode: 'land'`
 * ranks clusters by polygon land area (region maps pick Australia over scattered Pacific islands); `'bbox'` keeps
 * the historical bounding-box area for single-country frames.
 */
export function clusterZones(
  zones: readonly { polygons: readonly RawPolygon[] }[],
  threshold: number,
  merge?: { threshold: number; minSize: number; order?: 'count' | 'area'; areaMode?: 'land' | 'bbox' },
): ZoneCluster[] {
  const clusterArea = (indices: readonly number[]): number => {
    if (merge?.areaMode === 'bbox') {
      let area = 0;
      for (const index of indices) {
        const box = bboxOf(zones[index]!.polygons);
        if (box !== null) area += bboxArea(box);
      }
      return area;
    }
    return zoneLandArea(indices.map((index) => zones[index]!));
  };
  const boxes = zones.map((zone) => zone.polygons.map((polygon) => polygonBbox(polygon)).filter((box): box is Bbox => box !== null));
  const parent = zones.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[i] !== root) {
      const next = parent[i]!;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      if (find(i) === find(j)) continue;
      if (boxesGap(boxes[i]!, boxes[j]!) <= threshold) union(i, j);
    }
  }
  if (merge !== undefined) {
    // Collapse to the base groups first, then merge big nearby groups.
    const groups = new Map<number, number[]>();
    for (let i = 0; i < zones.length; i++) {
      const root = find(i);
      const list = groups.get(root);
      if (list === undefined) groups.set(root, [i]);
      else list.push(i);
    }
    const list = [...groups.values()];
    const parent2 = list.map((_, i) => i);
    const find2 = (i: number): number => {
      let root = i;
      while (parent2[root] !== root) root = parent2[root]!;
      while (parent2[i] !== root) {
        const next = parent2[i]!;
        parent2[i] = root;
        i = next;
      }
      return root;
    };
    const gapOf = (a: readonly number[], b: readonly number[]): number => {
      let best = Infinity;
      for (const i of a) {
        for (const j of b) {
          const gap = boxesGap(boxes[i]!, boxes[j]!);
          if (gap < best) best = gap;
          if (best === 0) return 0;
        }
      }
      return best;
    };
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.length < merge.minSize) continue;
      for (let j = i + 1; j < list.length; j++) {
        if (list[j]!.length < merge.minSize) continue;
        if (find2(i) === find2(j)) continue;
        if (gapOf(list[i]!, list[j]!) <= merge.threshold) {
          const ra = find2(i);
          const rb = find2(j);
          if (ra !== rb) parent2[Math.max(ra, rb)] = Math.min(ra, rb);
        }
      }
    }
    const merged = new Map<number, number[]>();
    for (let i = 0; i < list.length; i++) {
      const root = find2(i);
      const current = merged.get(root);
      if (current === undefined) merged.set(root, [...list[i]!]);
      else current.push(...list[i]!);
    }
    const out: ZoneCluster[] = [];
    for (const indices of merged.values()) {
      indices.sort((a, b) => a - b);
      out.push({ indices, area: clusterArea(indices) });
    }
    const order = merge.order ?? 'count';
    out.sort((a, b) => {
      if (order === 'area' && a.area !== b.area) return b.area - a.area;
      return b.indices.length - a.indices.length || b.area - a.area || a.indices[0]! - b.indices[0]!;
    });
    return out;
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < zones.length; i++) {
    const root = find(i);
    const list = groups.get(root);
    if (list === undefined) groups.set(root, [i]);
    else list.push(i);
  }
  const out: ZoneCluster[] = [];
  for (const indices of groups.values()) {
    out.push({ indices, area: clusterArea(indices) });
  }
  out.sort((a, b) => b.indices.length - a.indices.length || b.area - a.area || a.indices[0]! - b.indices[0]!);
  return out;
}

/** Applies the reviewed zone overrides (for example Crimea pending decision) to the extracted zones. Pure. */
export function applyZoneOverrides(
  zonesByIso: Map<string, RawZone[]>,
  overrides: Readonly<Record<string, { zones: readonly string[]; adm0: string }>> | undefined,
): void {
  if (overrides === undefined) return;
  for (const override of Object.values(overrides)) {
    const wanted = new Set(override.zones);
    for (const [iso, zones] of [...zonesByIso]) {
      const moved = zones.filter((zone) => wanted.has(zone.key));
      if (moved.length === 0) continue;
      if (iso === override.adm0) {
        moved.length = 0;
        continue;
      }
      const rest = zones.filter((zone) => !wanted.has(zone.key));
      if (rest.length === 0) zonesByIso.delete(iso);
      else zonesByIso.set(iso, rest);
      const target = zonesByIso.get(override.adm0);
      if (target === undefined) zonesByIso.set(override.adm0, [...moved]);
      else target.push(...moved);
      moved.length = 0;
    }
  }
}

/** Extracts every named admin-1 zone grouped by country, keeping countries with at least `minZones` zones. */
export function extractZones(source: unknown, minZones = 4): Map<string, RawZone[]> {
  const groups = new Map<string, { iso?: string; zones: RawZone[] }>();
  if (!isObject(source)) return new Map();
  const features = source.features;
  if (!Array.isArray(features)) return new Map();
  let ord = 0;
  for (const raw of features) {
    if (!isObject(raw)) continue;
    const properties = isObject(raw.properties) ? raw.properties : null;
    if (properties === null) continue;
    const isoRaw = properties.iso_a2;
    const iso = typeof isoRaw === 'string' && /^[A-Z]{2}$/.test(isoRaw) ? isoRaw : undefined;
    const adm0 = typeof properties.adm0_a3 === 'string' && properties.adm0_a3 !== '' ? properties.adm0_a3 : iso;
    if (adm0 === undefined) continue;
    const rawName = properties.name_es ?? properties.name;
    if (typeof rawName !== 'string' || rawName.trim() === '') continue;
    const polygons = readGeometry(raw.geometry);
    if (polygons === null || polygons.length === 0) continue;
    const rawKey = properties.adm1_code;
    const key = typeof rawKey === 'string' && rawKey.trim() !== '' ? rawKey : `${adm0}-${ord}`;
    ord++;
    const name = cleanName(rawName, key);
    const regionRaw = properties.region;
    const region = typeof regionRaw === 'string' && regionRaw.trim() !== '' ? cleanName(regionRaw, '') : '';
    const sourceName = typeof properties.name === 'string' ? cleanName(properties.name, '') : '';
    const nameEn = typeof properties.name_en === 'string' ? cleanName(properties.name_en, '') : '';
    const typeEn = typeof properties.type_en === 'string' ? cleanName(properties.type_en, '') : '';
    const zone: RawZone = {
      key,
      name,
      ...(nameEn === '' ? {} : { nameEn }),
      ...(region === '' ? {} : { region }),
      ...(sourceName === '' ? {} : { sourceName }),
      ...(typeEn === '' ? {} : { typeEn }),
      polygons,
    };
    let group = groups.get(adm0);
    if (group === undefined) {
      group = { zones: [] };
      groups.set(adm0, group);
    }
    if (group.iso === undefined && iso !== undefined) group.iso = iso;
    group.zones.push(zone);
  }
  const out = new Map<string, RawZone[]>();
  for (const group of groups.values()) {
    if (group.iso === undefined || group.zones.length < minZones || out.has(group.iso)) continue;
    const zones = group.zones;
    // Keys must be unique inside a country; a duplicate gets a numeric suffix.
    const used = new Set<string>();
    for (const zone of zones) {
      let key = zone.key;
      let n = 2;
      while (used.has(key)) key = `${zone.key}-${n++}`;
      used.add(key);
      zone.key = key;
    }
    out.set(group.iso, zones);
  }
  // Deterministic order of countries by id.
  return new Map([...out.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}
