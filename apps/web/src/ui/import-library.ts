// Map library screen (spec 052 delivery 1): pick a country from the Natural Earth library or an invented map,
// review and name it, convert in the existing worker and upload straight to "Mis mapas".
// Also hosts the 3-step guide that hands off a user's own GeoJSON file to the existing importer wizard.
import type { SourceSummary } from '@mbrg/build-map/importer';
import type { OwnMap } from '@mbrg/protocol';
import { isValidName, namesIn, type MapSourceId } from '@mbrg/shared';
import { signInHref } from '../core/account';
import { distinctFactionColors } from '../core/colors';
import {
  hasRegionalFlagCountry,
  loadFlagCatalogue,
  loadRegionalFlagCountries,
  type CatalogueFlag,
  type RegionalCatalogueFlag,
  type RegionalCatalogueOutcome,
} from './flag-catalogue';
import { suggestImportState } from '../core/import-form-model';
import type { ImportState } from '../core/import-curation';
import { stageProgress, jobFailureItems, stageInfoOf, uploadFailureItems, type ImportErrorItem } from '../core/import-errors';
import { refuseFile, type ConvertedPackage, type JobStage } from '../core/import-messages';
import type { ImportSession } from '../core/import-session';
import { INVENTED_COUNTS, inventedMap, type InventedCount } from '../core/invented-map';
import {
  LIBRARY_CONTEXT_URL,
  LIBRARY_INDEX_URL,
  excludedZones,
  libraryCountryUrl,
  libraryFactions,
  libraryRegionRequest,
  libraryRegionThumbUrl,
  libraryRegionUrl,
  libraryRequest,
  readLibraryCountry,
  readLibraryIndex,
  readLibraryRegion,
  regionLibraryMap,
  searchLibraryCountries,
  searchLibraryRegions,
  type LibraryIndexEntry,
  type LibraryMap,
  type LibraryPoint,
  type LibraryRegion,
  type LibraryRegionIndexEntry,
  type LibraryRegionMode,
  type LibraryZone,
} from '../core/map-library';
import {
  HISTORICAL_INDEX_URL,
  historicalLibraryRequest,
  libraryHistoricalThumbUrl,
  libraryHistoricalUrl,
  readHistoricalIndex,
  readHistoricalMap,
  type HistoricalIndexEntry,
} from '../core/historical-library';
import { libraryFlagMatches, libraryFlagsAllowed, libraryRegionalCountries, type LibraryFlagOptions, type LibraryFlagSource } from '../core/library-flags';
import { libraryCreditParts } from '../core/map-credit';
import { STRINGS, currentLanguage, fillTemplate } from '../core/strings';
import { dropCurrentScreenFromTrail } from './back-nav';
import { catalogueFlagCell, catalogueFlagProvenance } from './flag-source';
import { packageFlags, type FlagPackageFiles } from './flag-package';
import { displayCatalogueName, type PreparedFlagEntry } from './import-flags';
import { setImportWorkDirty } from './import-work';
import { loadLibraryBytes, type PlayNet } from './live-net';
import { after, type Cancel } from './live-timer';
import { button, h } from './play-dom';
import { randomUint32 } from './web-crypto';

export const FEATURED_COUNTRY_IDS: readonly string[] = ['ES', 'IT', 'MX'];

/** Spec 052 FR-987: the data of the country and region maps; invented maps name no source. */
const LIBRARY_SOURCE: MapSourceId = 'natural-earth';
const HISTORICAL_SOURCE: MapSourceId = 'cliopatria';

type LibraryTab = 'countries' | 'regions' | 'historical' | 'invented';
const TAB_ORDER: readonly LibraryTab[] = ['countries', 'regions', 'historical', 'invented'];

const GUIDE_GEOBOUNDARIES_URL = 'https://www.geoboundaries.org';
const GUIDE_AZGAAR_URL = 'https://azgaar.github.io/Fantasy-Map-Generator/';

type LoadBytes = (url: string) => Promise<Uint8Array | null>;

const CONTEXT_TIMEOUT_MS = 30_000;
const defaultLoadBytes: LoadBytes = (url) => loadLibraryBytes(url);
/** One shared context download per loader, i.e. per page: the default loader is a module constant. */
const contextLoads = new WeakMap<LoadBytes, Promise<Blob | null>>();

/** The context as a Blob, or null when it is missing or not a complete feature collection. */
function contextBlobOf(bytes: Uint8Array | null): Blob | null {
  if (bytes === null) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { features?: unknown };
    if (!Array.isArray(parsed.features) || parsed.features.length === 0) return null;
  } catch {
    return null;
  }
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/geo+json' });
}

/** Fetches the shared neighbours file once; a failed or hung download is forgotten so that a retry asks again. */
function loadContext(load: LoadBytes): Promise<Blob | null> {
  const known = contextLoads.get(load);
  if (known !== undefined) return known;
  const pending: Promise<Blob | null> = new Promise<Blob | null>((resolve) => {
    const settle = (blob: Blob | null): void => {
      cancelTimeout();
      if (blob === null && contextLoads.get(load) === pending) contextLoads.delete(load);
      resolve(blob);
    };
    const cancelTimeout = after(CONTEXT_TIMEOUT_MS, () => settle(null));
    void load(LIBRARY_CONTEXT_URL).then(
      (bytes) => settle(contextBlobOf(bytes)),
      () => settle(null),
    );
  });
  contextLoads.set(load, pending);
  return pending;
}

/** Names for the "left out" warning: a country whose every zone is left out is named once, by its own name. */
function leftOutNames(map: LibraryMap, parts: readonly LibraryRegion[], regionId: string | undefined): string[] {
  const lang = currentLanguage();
  const excluded = excludedZones(map);
  const countries = parts.find((part) => part.id === regionId)?.countries ?? [];
  const zones = parts.flatMap((part) => part.zones);
  const out = new Set(excluded.map((zone) => zone.key));
  const names = new Set<string>();
  for (const zone of excluded) {
    const owner = zones.find((z) => z.key === zone.key)?.country;
    const whole = owner !== undefined && zones.every((z) => z.country !== owner || out.has(z.key));
    const entry = (whole ? countries.find((c) => c.id === owner) : undefined) ?? zone;
    names.add(namesIn(entry, lang).name);
  }
  return [...names];
}

export function filterNonFeatured(countries: readonly LibraryIndexEntry[]): LibraryIndexEntry[] {
  const featured = new Set(FEATURED_COUNTRY_IDS);
  return countries.filter((entry) => !featured.has(entry.id));
}

export interface LibraryAdvancedHandoff {
  readonly file: File;
  readonly summary: SourceSummary;
  readonly state: ImportState;
}

export interface ImportLibraryDeps {
  readonly session: ImportSession;
  readonly net: PlayNet;
  readonly authBase?: string;
  readonly loadBytes?: (url: string) => Promise<Uint8Array | null>;
  readonly randomUint32?: () => number;
  readonly ownFileSlot?: HTMLElement;
  /** `resume` puts the library back on the screen it handed off from, with its choices kept. */
  readonly onOpenAdvanced: (handoff?: LibraryAdvancedHandoff, resume?: () => void) => void;
  /** What the page "Volver" link does on the current screen; undefined keeps it going to the previous page. */
  readonly setBackAction?: (action: (() => void) | undefined) => void;
  /** Spec 052 FR-990: loads the built-in flag catalogue lazily, only when the review asks for it. */
  readonly catalogueLoader?: () => Promise<readonly CatalogueFlag[]>;
  /** Spec 052 T4.9: loads only the requested countries' regional flags lazily, at review. */
  readonly regionalCatalogueLoader?: (countries: readonly string[]) => Promise<RegionalCatalogueOutcome | readonly RegionalCatalogueFlag[]>;
}

interface ProjectedBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface ScreenPolygon {
  readonly name: string;
  readonly outer: [number, number][];
  readonly holes: [number, number][][];
  readonly color: string;
}

interface InsetFrameRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DrawnPreview {
  readonly polygons: readonly ScreenPolygon[];
  readonly insetRects: readonly InsetFrameRect[];
  /** The part of the canvas the converted map keeps, when the preview is cropped. */
  readonly clip?: InsetFrameRect;
}

const DEG_RAD = Math.PI / 180;
// Mirrors INSET_MARGIN_SHARE in tools/build-map/src/importer/views.ts (not imported to keep @mbrg/build-map out of first load).
const INSET_MARGIN_SHARE = 0.05;

function wrapLonDeg(lon: number, lon0: number): number {
  let r = (((lon - lon0) % 360) + 360) % 360;
  if (r > 180) r -= 360;
  return r;
}

function projectLaea(lon: number, lat: number, lon0: number, lat0: number): [number, number] {
  const lam = wrapLonDeg(lon, lon0) * DEG_RAD;
  const phi = lat * DEG_RAD;
  const phi0 = lat0 * DEG_RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinPhi0 = Math.sin(phi0);
  const cosPhi0 = Math.cos(phi0);
  const cosLam = Math.cos(lam);
  const sinLam = Math.sin(lam);
  const denom = 1 + sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosLam;
  const k = denom > 1e-12 ? Math.sqrt(2 / denom) : 1;
  return [k * cosPhi * sinLam, k * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosLam)];
}

function makeProjector(kind: LibraryMap['params']['projection'], lon0: number, lat0: number): (lon: number, lat: number) => [number, number] {
  if (kind === 'laea') return (lon, lat) => projectLaea(lon, lat, lon0, lat0);
  const cosLat0 = Math.max(0.2, Math.cos(lat0 * DEG_RAD));
  return (lon, lat) => [wrapLonDeg(lon, lon0) * DEG_RAD * cosLat0, lat * DEG_RAD];
}

function zoneRange(zones: readonly LibraryZone[]): { west: number; east: number; shiftedWest: number; shiftedEast: number; south: number; north: number } | null {
  let west = Infinity;
  let east = -Infinity;
  let shiftedWest = Infinity;
  let shiftedEast = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const zone of zones) {
    for (const poly of zone.polygons) {
      for (const ring of [poly.outer, ...poly.holes]) {
        for (const [lon, lat] of ring) {
          if (lon < west) west = lon;
          if (lon > east) east = lon;
          const s = lon < 0 ? lon + 360 : lon;
          if (s < shiftedWest) shiftedWest = s;
          if (s > shiftedEast) shiftedEast = s;
          if (lat < south) south = lat;
          if (lat > north) north = lat;
        }
      }
    }
  }
  return west > east ? null : { west, east, shiftedWest, shiftedEast, south, north };
}

function centerLonOf(r: { west: number; east: number; shiftedWest: number; shiftedEast: number }): number {
  const raw = r.east - r.west;
  const shifted = r.shiftedEast - r.shiftedWest;
  const mid = shifted < raw ? (r.shiftedWest + r.shiftedEast) / 2 : (r.west + r.east) / 2;
  return wrapLonDeg(mid, 0);
}

function matchInsetZoneKeys(map: LibraryMap): { mainZones: LibraryZone[]; insetGroups: { zones: LibraryZone[]; at: readonly [number, number]; scale?: number }[] } {
  const excluded = new Set(map.exclude);
  const playable = map.zones.filter((z) => !excluded.has(z.key));
  const used = new Set<string>();
  const insetGroups: { zones: LibraryZone[]; at: readonly [number, number]; scale?: number }[] = [];

  for (const inset of map.insets) {
    const matched: LibraryZone[] = [];
    for (const zone of playable) {
      if (used.has(zone.key)) continue;
      let hit = true;
      for (const filter of inset.select) {
        if ('property' in filter && filter.property === 'key') {
          if ('eq' in filter && filter.eq !== zone.key) hit = false;
          if ('in' in filter && !filter.in.includes(zone.key)) hit = false;
        } else {
          hit = false;
        }
      }
      if (hit && inset.select.length > 0) {
        matched.push(zone);
        used.add(zone.key);
      }
    }
    if (matched.length > 0) insetGroups.push({ zones: matched, at: inset.at, ...(inset.scale === undefined ? {} : { scale: inset.scale }) });
  }

  const mainZones = playable.filter((z) => !used.has(z.key));
  return { mainZones, insetGroups };
}

function zoneColorMap(map: LibraryMap, grouping: 'zones' | 'regions'): Map<string, string> {
  const excluded = new Set(map.exclude);
  const playable = map.zones.filter((z) => !excluded.has(z.key));
  const mapOut = new Map<string, string>();
  if (grouping === 'regions' && map.regions.length > 0) {
    const palette = distinctFactionColors(map.regions.length);
    const stored = map.regionColors !== undefined && map.regionColors.length === map.regions.length ? map.regionColors : undefined;
    const byRegion = new Map(map.regions.map((r, i) => [r, stored?.[i] ?? palette[i]!]));
    for (const z of playable) {
      mapOut.set(z.key, byRegion.get(z.region ?? '') ?? '#8f7d5e');
    }
  } else {
    const palette = distinctFactionColors(playable.length);
    playable.forEach((z, i) => {
      mapOut.set(z.key, z.color ?? palette[i]!);
    });
  }
  return mapOut;
}

function boxOfRings(rings: readonly (readonly [number, number][])[]): ProjectedBox {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY };
}

/** Places a LibraryMap (main body + insets) into the importer's side x side pixel space. */
export function placeLibraryMap(map: LibraryMap): {
  readonly polygons: { readonly key: string; readonly name: string; readonly outer: [number, number][]; readonly holes: [number, number][][] }[];
  readonly insetRects: InsetFrameRect[];
} | null {
  const { mainZones, insetGroups } = matchInsetZoneKeys(map);
  const mainRange = zoneRange(mainZones.length > 0 ? mainZones : map.zones);
  if (mainRange === null) return null;

  const mainLon0 = centerLonOf(mainRange);
  const mainLat0 = (mainRange.south + mainRange.north) / 2;
  const mainProj = makeProjector(map.params.projection, mainLon0, mainLat0);

  const projectZone = (zone: LibraryZone, proj: (lon: number, lat: number) => [number, number]) =>
    zone.polygons.map((poly) => ({
      outer: poly.outer.map(([lon, lat]: LibraryPoint) => proj(lon, lat)),
      holes: poly.holes.map((hole) => hole.map(([lon, lat]: LibraryPoint) => proj(lon, lat))),
    }));

  const mainProjected = mainZones.map((zone) => ({
    zone,
    polys: projectZone(zone, mainProj),
  }));

  const allMainRings: [number, number][][] = [];
  for (const item of mainProjected) {
    for (const p of item.polys) {
      allMainRings.push(p.outer);
    }
  }
  const mb = boxOfRings(allMainRings);
  const mainSpan = Math.max(mb.maxX - mb.minX, mb.maxY - mb.minY, 1e-6);
  const marginRatio = map.params.margin;
  const sideRatio = 1 + 2 * marginRatio;
  const mainFrameSide = mainSpan * sideRatio;
  const frameWest = (mb.minX + mb.maxX - mainFrameSide) / 2;
  const frameNorth = (mb.minY + mb.maxY + mainFrameSide) / 2;
  const pixel = mainFrameSide / map.params.side;
  const insetMarginPlane = Math.min(marginRatio, INSET_MARGIN_SHARE) * mainFrameSide;

  // Map everything into the importer's side x side pixel space first so insets match their real placement.
  const placedPolys: { key: string; name: string; outer: [number, number][]; holes: [number, number][][] }[] = [];
  const rawInsetRects: InsetFrameRect[] = [];

  for (const item of mainProjected) {
    for (const p of item.polys) {
      placedPolys.push({
        key: item.zone.key,
        name: namesIn(item.zone, currentLanguage()).name,
        outer: p.outer.map(([x, y]) => [(x - frameWest) / pixel, (frameNorth - y) / pixel]),
        holes: p.holes.map((ring) => ring.map(([x, y]) => [(x - frameWest) / pixel, (frameNorth - y) / pixel])),
      });
    }
  }

  for (const group of insetGroups) {
    const r = zoneRange(group.zones);
    if (r === null) continue;
    const lon0 = centerLonOf(r);
    const lat0 = (r.south + r.north) / 2;
    const proj = makeProjector(map.params.projection, lon0, lat0);
    const projected = group.zones.map((zone) => ({
      zone,
      polys: projectZone(zone, proj),
    }));
    const rings: [number, number][][] = [];
    for (const item of projected) for (const p of item.polys) rings.push(p.outer);
    const ib = boxOfRings(rings);
    const insetPixel = pixel / (group.scale ?? 1);
    const iWest = ib.minX - insetMarginPlane;
    const iNorth = ib.maxY + insetMarginPlane;
    const iw = Math.max(1, (ib.maxX + insetMarginPlane - iWest) / insetPixel);
    const ih = Math.max(1, (iNorth - (ib.minY - insetMarginPlane)) / insetPixel);
    rawInsetRects.push({ x: group.at[0], y: group.at[1], w: iw, h: ih });

    for (const item of projected) {
      for (const p of item.polys) {
        placedPolys.push({
          key: item.zone.key,
          name: namesIn(item.zone, currentLanguage()).name,
          outer: p.outer.map(([x, y]) => [group.at[0] + (x - iWest) / insetPixel, group.at[1] + (iNorth - y) / insetPixel]),
          holes: p.holes.map((ring) => ring.map(([x, y]) => [group.at[0] + (x - iWest) / insetPixel, group.at[1] + (iNorth - y) / insetPixel])),
        });
      }
    }
  }

  return { polygons: placedPolys, insetRects: rawInsetRects };
}

/** Projects a LibraryMap (including inset positions relative to params.side) into canvas pixel space. */
export function layoutLibraryPreview(
  map: LibraryMap,
  width: number,
  height: number,
  grouping: 'zones' | 'regions',
  padding = 18,
  cropped = false,
): DrawnPreview {
  const placed = placeLibraryMap(map);
  if (placed === null) return { polygons: [], insetRects: [] };

  const colors = zoneColorMap(map, grouping);
  const placedPolys = placed.polygons;
  const rawInsetRects = placed.insetRects;

  // Historical maps carry land far beyond their frame: the converter cuts it at `params.crop`, and so does the preview.
  const crop = cropped ? map.params.crop : undefined;
  const contentRings: [number, number][][] =
    crop === undefined ? placedPolys.map((p) => p.outer) : [[[crop.x, crop.y], [crop.x + crop.width, crop.y + crop.height]]];
  for (const rect of crop === undefined ? rawInsetRects : []) {
    contentRings.push([
      [rect.x, rect.y],
      [rect.x + rect.w, rect.y + rect.h],
    ]);
  }
  const cb = boxOfRings(contentRings);
  const cw = Math.max(1, cb.maxX - cb.minX);
  const ch = Math.max(1, cb.maxY - cb.minY);
  const drawW = Math.max(1, width - padding * 2);
  const drawH = Math.max(1, height - padding * 2);
  const scale = Math.min(drawW / cw, drawH / ch);
  const ox = padding + (drawW - cw * scale) / 2 - cb.minX * scale;
  const oy = padding + (drawH - ch * scale) / 2 - cb.minY * scale;

  const polygons: ScreenPolygon[] = placedPolys.map((p) => ({
    name: p.name,
    color: colors.get(p.key) ?? '#8f7d5e',
    outer: p.outer.map(([x, y]) => [x * scale + ox, y * scale + oy]),
    holes: p.holes.map((ring) => ring.map(([x, y]) => [x * scale + ox, y * scale + oy])),
  }));
  const insetRects: InsetFrameRect[] = rawInsetRects.map((rect) => ({
    x: rect.x * scale + ox,
    y: rect.y * scale + oy,
    w: rect.w * scale,
    h: rect.h * scale,
  }));
  if (crop === undefined) return { polygons, insetRects };
  return { polygons, insetRects, clip: { x: crop.x * scale + ox, y: crop.y * scale + oy, w: crop.width * scale, h: crop.height * scale } };
}

function pointInRing2d(px: number, py: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function drawLibraryMapPreview(
  canvas: HTMLCanvasElement,
  map: LibraryMap,
  grouping: 'zones' | 'regions' = 'zones',
  padding = 18,
  cropped = false,
): DrawnPreview {
  const ctx = canvas.getContext('2d');
  const w = canvas.width || 800;
  const h = canvas.height || 520;
  const layout = layoutLibraryPreview(map, w, h, grouping, padding, cropped);
  if (ctx === null) return layout;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#24414d';
  ctx.fillRect(0, 0, w, h);

  if (typeof ctx.save === 'function' && typeof ctx.setLineDash === 'function') {
    for (const rect of layout.insetRects) {
      ctx.save();
      ctx.fillStyle = 'rgba(26, 46, 56, 0.72)';
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = 'rgba(192, 153, 79, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
      ctx.restore();
    }
  }

  const clip = layout.clip;
  if (clip !== undefined) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
  }
  for (const poly of layout.polygons) {
    ctx.beginPath();
    poly.outer.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    for (const hole of poly.holes) {
      hole.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fillStyle = poly.color;
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(20, 16, 12, 0.55)';
    ctx.lineWidth = 0.85;
    ctx.stroke();
  }
  if (clip !== undefined) ctx.restore();
  return layout;
}

function zoneNameAt(preview: DrawnPreview, x: number, y: number): string {
  const c = preview.clip;
  if (c !== undefined && (x < c.x || x > c.x + c.w || y < c.y || y > c.y + c.h)) return '';
  for (let i = preview.polygons.length - 1; i >= 0; i--) {
    const p = preview.polygons[i]!;
    if (!pointInRing2d(x, y, p.outer)) continue;
    let inHole = false;
    for (const hole of p.holes) {
      if (pointInRing2d(x, y, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return p.name;
  }
  return '';
}

function formatEntryMeta(entry: LibraryIndexEntry): string {
  if (entry.regions > 0) {
    return fillTemplate(STRINGS.libZonesAndRegions, { count: entry.zones, total: entry.regions });
  }
  return fillTemplate(STRINGS.libZonesCount, { count: entry.zones });
}

export function formatApproxDuration(factions: number): string {
  const rounds = Math.max(0, factions - 1);
  if (rounds < 60) return fillTemplate(STRINGS.createDurationMin, { value: rounds });
  const hours = Math.floor(rounds / 60);
  const mins = rounds % 60;
  if (mins === 0) return fillTemplate(STRINGS.createDurationHours, { value: hours });
  return fillTemplate(STRINGS.createDurationHoursMin, { count: hours, value: mins });
}

const continentDisplay = (entry: LibraryRegionIndexEntry): string =>
  currentLanguage() === 'en' ? (entry.continentEn ?? entry.continent) : entry.continent;

export function continentsOf(regions: readonly LibraryRegionIndexEntry[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of regions) {
    const label = continentDisplay(entry);
    if (!seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out.sort((a, b) => a.localeCompare(b, currentLanguage()));
}

export function regionsInContinent(regions: readonly LibraryRegionIndexEntry[], continent: string): LibraryRegionIndexEntry[] {
  const lang = currentLanguage();
  return regions
    .filter((entry) => continentDisplay(entry) === continent)
    .sort((a, b) => {
      const aWhole = a.modes.provinces === undefined ? 0 : 1;
      const bWhole = b.modes.provinces === undefined ? 0 : 1;
      if (aWhole !== bWhole) return aWhole - bWhole;
      return namesIn(a, lang).name.localeCompare(namesIn(b, lang).name, lang);
    });
}

function isWholeContinentEntry(entry: LibraryRegionIndexEntry): boolean {
  return entry.modes.provinces === undefined;
}

function isWholeContinentRegion(region: LibraryRegion): boolean {
  return region.parts.length > 0 || region.modes.provinces === undefined;
}

function formatRegionCardMeta(entry: LibraryRegionIndexEntry): string {
  if (entry.modes.provinces === undefined) {
    return fillTemplate(STRINGS.libRegionCountriesMeta, { count: entry.modes.countries });
  }
  return fillTemplate(STRINGS.libRegionSubMeta, {
    count: entry.modes.countries,
    total: entry.modes.provinces,
  });
}

function regionDefaultName(name: string, mode: LibraryRegionMode): string {
  return mode === 'provinces' ? fillTemplate(STRINGS.libRegionProvincesNameSuffix, { name }) : name;
}

function isPhoneViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') return window.matchMedia('(max-width: 900px)').matches;
  return typeof window.innerWidth === 'number' && window.innerWidth <= 900;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** On a phone the panel of the chosen card sits below the grid: bring it into view. */
function revealPanel(panel: HTMLElement): void {
  panel.focus?.({ preventScroll: true });
  panel.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
}

function loadingBox(pane: HTMLElement, text: string): HTMLElement {
  const box = h('div', 'lib-loading-box', pane);
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  h('div', '', box).textContent = text;
  h('i', '', h('div', 'lib-bar', box));
  return box;
}

function errorRow(pane: HTMLElement, text: string, action: string, onAction: () => void): HTMLElement {
  const alert = h('div', 'import-alert lib-error-row', pane);
  alert.setAttribute('role', 'alert');
  h('span', '', alert).textContent = text;
  button(alert, action, onAction, 'hud-btn');
  return alert;
}

/** A card with its picture, as in the region and historical grids. */
function pictureCard(
  wrap: HTMLElement,
  options: { thumbUrl: string; name: string; meta: string; pressed: boolean; onPick: () => void },
): { card: HTMLButtonElement; thumb: HTMLImageElement } {
  const card = button(wrap, '', options.onPick, 'lib-card');
  card.setAttribute('aria-pressed', String(options.pressed));
  const thumb = h('img', 'lib-card-thumb', card) as HTMLImageElement;
  thumb.setAttribute('src', options.thumbUrl);
  thumb.alt = '';
  thumb.setAttribute('aria-hidden', 'true');
  thumb.loading = 'lazy';
  thumb.decoding = 'async';
  const body = h('div', 'lib-card-body', card);
  h('span', 'lib-card-name', body).textContent = options.name;
  h('span', 'lib-card-meta hud-num', body).textContent = options.meta;
  return { card, thumb };
}

/** The panel under a card grid: heading and a note beside it. The caller adds its choices and `panelContinue`. */
function pickPanel(pane: HTMLElement, id: string): { panel: HTMLElement; heading: HTMLElement; note: HTMLElement } {
  const panel = h('div', 'reg-mode-panel', pane);
  panel.id = `${id}-panel`;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-labelledby', `${id}-title`);
  const head = h('div', 'reg-mode-head', panel);
  const heading = h('h2', 'reg-mode-title', head);
  heading.id = `${id}-title`;
  return { panel, heading, note: h('p', 'reg-mode-note', head) };
}

function panelContinue(panel: HTMLElement, id: string, onClick: () => void): void {
  const foot = h('div', 'reg-mode-foot', panel);
  button(foot, STRINGS.libRegionContinueBtn, onClick, 'hud-btn primary').id = id;
}

function isUncertainUploadOutcome(outcome: string): boolean {
  return (
    outcome === 'network' ||
    outcome === 'retry' ||
    outcome === 'unavailable' ||
    outcome === 'validator-timeout' ||
    outcome === 'fatal'
  );
}

function isAuthUploadOutcome(outcome: string): boolean {
  return outcome === 'unauthorized' || outcome === 'forbidden' || outcome === 'sign-in-disabled';
}

function libStageLabel(stage: JobStage): string {
  return stage === 'reading' ? STRINGS.libStageReading : stageInfoOf(stage).label;
}

export function mountImportLibrary(parent: HTMLElement, deps: ImportLibraryDeps): () => void {
  const loadBytes = deps.loadBytes ?? defaultLoadBytes;
  const nextSeed = deps.randomUint32 ?? (() => randomUint32());

  let disposed = false;
  let countryReqId = 0;
  let regionReqId = 0;
  let inspectReqId = 0;
  let cancelSlowTimer: Cancel | undefined;
  let step: 1 | 2 | 3 = 1;
  let activeTab: LibraryTab = 'countries';
  let showingGuide = false;
  let countries: LibraryIndexEntry[] | undefined;
  let regions: LibraryRegionIndexEntry[] | undefined;
  let indexError = false;
  let loadingIndex = false;
  let loadingCountry = false;
  let loadingRegion = false;
  let countryErrorId: string | undefined;
  let regionError: { id: string; name: string; mode: LibraryRegionMode } | undefined;
  let regionProgress = { done: 0, total: 1 };
  let searchQuery = '';
  let regionSearchQuery = '';
  let selectedContinent = '';
  let selectedRegionId = '';
  let selectedRegionMode: LibraryRegionMode = 'countries';

  let historicalEntries: HistoricalIndexEntry[] | undefined;
  let historicalIndexError = false;
  let loadingHistoricalIndex = false;
  let historicalReqId = 0;
  let loadingHistorical = false;
  let historicalErrorId: string | undefined;
  let selectedHistoricalId = '';
  let selectedHistoricalYear: number | undefined;

  const countryCache = new Map<string, LibraryMap>();
  const regionCache = new Map<string, LibraryRegion>();
  const historicalCache = new Map<string, LibraryMap>();

  // FR-990: "Con banderas" choice kept across steps and errors; the catalogue loads lazily at review only.
  // T4.9: the regional chunk loads only when the map has countries in the generated list of regional flags.
  let flagsChoice = true;
  let flagsCatalogue: readonly CatalogueFlag[] | undefined;
  let flagsRegionalCatalogue: readonly RegionalCatalogueFlag[] | undefined;
  let flagsPending: { readonly countries: readonly string[]; readonly promise: Promise<readonly CatalogueFlag[] | undefined> } | undefined;
  let flagsAttempt = 0;
  let flagsCatalogueFailed = false;
  let flagsViewId = 0;
  const flagsRegionalLoaded = new Set<string>();
  const flagsRegionalFailed = new Set<string>();
  const loadCatalogue = deps.catalogueLoader ?? loadFlagCatalogue;
  const loadRegionalCatalogue = deps.regionalCatalogueLoader ?? loadRegionalFlagCountries;
  const combinedCatalogue = (): readonly CatalogueFlag[] => [...(flagsCatalogue ?? []), ...(flagsRegionalCatalogue ?? [])];
  const regionalCountriesOf = (map: LibraryMap, options: LibraryFlagOptions): string[] =>
    libraryRegionalCountries(map, options).filter((country) => hasRegionalFlagCountry(country));
  const regionalDone = (countries: readonly string[]): boolean =>
    countries.every((country) => flagsRegionalLoaded.has(country) || flagsRegionalFailed.has(country));
  const ensureCatalogue = (requested: readonly string[]): Promise<readonly CatalogueFlag[] | undefined> => {
    const countries = [...new Set(requested.map((country) => country.toUpperCase()).filter((country) => hasRegionalFlagCountry(country)))];
    if (flagsCatalogue !== undefined && regionalDone(countries)) return Promise.resolve(combinedCatalogue());
    if (flagsPending !== undefined) {
      const covered = countries.every(
        (country) => flagsPending!.countries.includes(country) || flagsRegionalLoaded.has(country) || flagsRegionalFailed.has(country),
      );
      if (covered) return flagsPending.promise;
    }
    // A caller that needs more regional countries cannot reuse a narrower load in flight: wait for it, reload the world
    // catalogue if it failed, then load the missing countries. Only the latest attempt owns the failure state.
    const token = ++flagsAttempt;
    const prior = flagsPending;
    const pending = (async (): Promise<readonly CatalogueFlag[] | undefined> => {
      if (flagsCatalogue === undefined) {
        if (prior !== undefined) await prior.promise;
        if (flagsCatalogue === undefined) {
          try {
            flagsCatalogue = await loadCatalogue();
          } catch {
            if (flagsAttempt === token) flagsCatalogueFailed = true;
            return undefined;
          }
        }
      }
      const missing = countries.filter((country) => !flagsRegionalLoaded.has(country) && !flagsRegionalFailed.has(country));
      if (missing.length > 0) {
        try {
          const raw = await loadRegionalCatalogue(missing);
          const outcome: RegionalCatalogueOutcome = Array.isArray(raw)
            ? { flags: raw as readonly RegionalCatalogueFlag[], failed: [] }
            : (raw as RegionalCatalogueOutcome);
          const failed = new Set(outcome.failed.map((country) => country.toUpperCase()));
          const wanted = new Set(missing);
          const known = new Set((flagsRegionalCatalogue ?? []).map((flag) => flag.id));
          const additions = outcome.flags.filter(
            (flag) => flag.group === 'region' && flag.country !== undefined && wanted.has(flag.country) && !known.has(flag.id),
          );
          if (additions.length > 0) flagsRegionalCatalogue = [...(flagsRegionalCatalogue ?? []), ...additions];
          for (const country of missing) {
            if (failed.has(country)) flagsRegionalFailed.add(country);
            else flagsRegionalLoaded.add(country);
          }
        } catch {
          // One failed country must not hide the others: the caller loads each requested country independently.
          // A legacy all-or-nothing loader rejects the whole call; mark only this request's countries as failed.
          for (const country of missing) flagsRegionalFailed.add(country);
        }
      }
      if (flagsAttempt === token) flagsCatalogueFailed = false;
      return combinedCatalogue();
    })();
    const entry = { countries, promise: pending };
    flagsPending = entry;
    void pending.then(() => {
      if (flagsPending === entry) flagsPending = undefined;
    });
    return pending;
  };

  let invCount: InventedCount = 36;
  let invSeed = nextSeed();
  let invMap: LibraryMap = inventedMap(invSeed, invCount);

  let selectedMap: LibraryMap | undefined;
  let selectedSource: 'country' | 'region' | 'historical' | 'invented' = 'country';
  let selectedRegion: LibraryRegion | undefined;
  let selectedRegionParts: LibraryRegion[] = [];
  let mapName = '';
  let grouping: 'zones' | 'regions' = 'zones';
  let creating = false;
  let savedMap: OwnMap | undefined;
  let savedStats: { territories: number; factions: number } | undefined;

  let guideFile: File | undefined;
  let guideError = '';
  let guideOpening = false;

  const sourceId = (): MapSourceId | undefined =>
    selectedSource === 'invented' ? undefined : selectedSource === 'historical' ? HISTORICAL_SOURCE : LIBRARY_SOURCE;

  /** A historical download still on its way no longer opens the review. */
  const dropHistoricalPick = (): void => {
    historicalReqId++;
    loadingHistorical = false;
  };

  const clearSlowTimer = (): void => {
    if (cancelSlowTimer !== undefined) {
      cancelSlowTimer();
      cancelSlowTimer = undefined;
    }
  };

  const setOwnFileButton = (visible: boolean): void => {
    if (deps.ownFileSlot === undefined) return;
    deps.ownFileSlot.replaceChildren();
    if (!visible) return;
    const btn = button(
      deps.ownFileSlot,
      STRINGS.libOwnFileBtn,
      () => {
        if (disposed || creating) return;
        countryReqId++;
        regionReqId++;
        loadingCountry = false;
        loadingRegion = false;
        dropHistoricalPick();
        showingGuide = true;
        guideError = '';
        if (guideFile !== undefined) setImportWorkDirty(true);
        render();
      },
      'hud-btn lib-topbar-file-btn',
    );
    btn.setAttribute('aria-pressed', String(showingGuide));
  };

  const renderStepper = (active: 1 | 2 | 3, onChoose?: () => void): HTMLElement => {
    const nav = h('nav', 'import-steps', parent);
    nav.setAttribute('aria-label', STRINGS.importStepsLabel);
    const items: [1 | 2 | 3, string, string][] = [
      [1, STRINGS.importStepNum1, STRINGS.libStep1],
      [2, STRINGS.importStepNum2, STRINGS.libStep2],
      [3, STRINGS.importStepNum3, STRINGS.libStep3],
    ];
    for (const [num, roman, label] of items) {
      const cls = num < active ? 'import-step is-done' : num === active ? 'import-step is-active' : 'import-step';
      const item = num === 1 && active > 1 && onChoose !== undefined ? button(nav, '', onChoose, cls) : h('div', cls, nav);
      if (num === active) item.setAttribute('aria-current', 'step');
      h('span', 'import-step-num', item).textContent = roman;
      h('span', '', item).textContent = label;
    }
    return nav;
  };

  const backToChoose = (): void => {
    setImportWorkDirty(false);
    step = 1;
    render();
  };

  /** Hands off to the advanced importer; `resume` brings the guide back as it was left. */
  const handOff = (handoff?: LibraryAdvancedHandoff): void => {
    disposed = true;
    deps.onOpenAdvanced(handoff, () => {
      disposed = false;
      guideOpening = false;
      setImportWorkDirty(showingGuide && guideFile !== undefined);
      render();
    });
  };

  const canPaintStep1Countries = (): boolean =>
    !disposed && !creating && step === 1 && !showingGuide && activeTab === 'countries';

  const canPaintStep1Regions = (): boolean =>
    !disposed && !creating && step === 1 && !showingGuide && activeTab === 'regions';

  const canPaintStep1Historical = (): boolean =>
    !disposed && !creating && step === 1 && !showingGuide && activeTab === 'historical';

  const canPaintStep1Index = (): boolean =>
    canPaintStep1Countries() || canPaintStep1Regions();

  const fetchFeaturedThumbs = (entries: readonly LibraryIndexEntry[], canvases: Map<string, HTMLCanvasElement>): void => {
    for (const id of FEATURED_COUNTRY_IDS) {
      if (!entries.some((e) => e.id === id)) continue;
      const canvas = canvases.get(id);
      if (canvas === undefined) continue;
      const cached = countryCache.get(id);
      if (cached !== undefined) {
        drawLibraryMapPreview(canvas, cached, 'zones', 10);
        continue;
      }
      void loadBytes(libraryCountryUrl(id)).then((bytes) => {
        if (bytes === null) return;
        const parsed = readLibraryCountry(bytes);
        if (!parsed.ok) return;
        countryCache.set(id, parsed.value);
        if (canPaintStep1Countries()) {
          drawLibraryMapPreview(canvas, parsed.value, 'zones', 10);
        }
      });
    }
  };

  const loadIndex = (): void => {
    if (loadingIndex || disposed || creating) return;
    loadingIndex = true;
    indexError = false;
    countryErrorId = undefined;
    regionError = undefined;
    render();
    void loadBytes(LIBRARY_INDEX_URL).then((bytes) => {
      loadingIndex = false;
      if (bytes !== null) {
        const parsed = readLibraryIndex(bytes);
        if (parsed.ok) {
          countries = parsed.value.countries;
          regions = parsed.value.regions;
          const conts = continentsOf(regions);
          if (selectedContinent === '' || !conts.includes(selectedContinent)) {
            selectedContinent = conts[0] ?? '';
          }
          indexError = false;
          if (canPaintStep1Index()) render();
          return;
        }
      }
      indexError = true;
      if (canPaintStep1Index()) render();
    });
  };

  const regionPartsReady = (id: string): LibraryRegion[] | undefined => {
    const target = regionCache.get(id);
    if (target === undefined) return undefined;
    const loaded: LibraryRegion[] = [target];
    for (const partId of target.parts) {
      const part = regionCache.get(partId);
      if (part === undefined) return undefined;
      loaded.push(part);
    }
    return loaded;
  };

  let regionLoadingLabelEl: HTMLElement | undefined;
  let regionLoadingFillEl: HTMLElement | undefined;

  const paintRegionDownloadProgress = (): void => {
    if (regionLoadingLabelEl !== undefined) {
      regionLoadingLabelEl.textContent = fillTemplate(STRINGS.libLoadingRegionProgress, {
        count: Math.min(regionProgress.done, regionProgress.total),
        total: regionProgress.total,
      });
    }
    if (regionLoadingFillEl !== undefined) {
      const pct = regionProgress.total > 0 ? Math.round((regionProgress.done / regionProgress.total) * 100) : 0;
      regionLoadingFillEl.style.width = `${Math.max(8, Math.min(100, pct))}%`;
    }
  };

  const enterRegionReview = (loaded: LibraryRegion[], target: LibraryRegion, mode: LibraryRegionMode): void => {
    const safeMode: LibraryRegionMode = mode === 'provinces' && !isWholeContinentRegion(target) ? 'provinces' : 'countries';
    selectedMap = regionLibraryMap(loaded, target.id, safeMode);
    selectedSource = 'region';
    selectedRegion = target;
    selectedRegionParts = loaded;
    selectedRegionMode = safeMode;
    mapName = regionDefaultName(namesIn(target, currentLanguage()).name, safeMode);
    grouping = 'zones';
    regionError = undefined;
    step = 2;
    render();
  };

  const openRegion = (id: string, mode: LibraryRegionMode): void => {
    if (disposed || creating) return;
    countryReqId++;
    loadingCountry = false;
    const ready = regionPartsReady(id);
    if (ready !== undefined) {
      regionReqId++;
      loadingRegion = false;
      enterRegionReview(ready, ready[0]!, mode);
      return;
    }
    const myReq = ++regionReqId;
    loadingRegion = true;
    regionError = undefined;
    const existingTarget = regionCache.get(id);
    regionProgress = existingTarget !== undefined
      ? {
          done: 1 + existingTarget.parts.filter((p) => regionCache.has(p)).length,
          total: 1 + existingTarget.parts.length,
        }
      : { done: 0, total: 1 };
    render();

    const failRegion = (): void => {
      if (myReq !== regionReqId) return;
      loadingRegion = false;
      if (!canPaintStep1Regions()) return;
      const errEntry = regions?.find((r) => r.id === id) ?? regionCache.get(id);
      const errName = errEntry === undefined ? id : namesIn(errEntry, currentLanguage()).name;
      regionError = { id, name: errName, mode };
      render();
    };

    const loadParts = (target: LibraryRegion): void => {
      const total = 1 + target.parts.length;
      const missing = target.parts.filter((partId) => !regionCache.has(partId));
      regionProgress = { done: total - missing.length, total };
      if (myReq === regionReqId && canPaintStep1Regions()) paintRegionDownloadProgress();

      if (missing.length === 0) {
        if (myReq !== regionReqId) return;
        loadingRegion = false;
        if (!canPaintStep1Regions()) return;
        const loaded = [target, ...target.parts.map((p) => regionCache.get(p)!)];
        enterRegionReview(loaded, target, mode);
        return;
      }

      let failed = false;
      let remaining = missing.length;
      for (const partId of missing) {
        void loadBytes(libraryRegionUrl(partId)).then((bytes) => {
          if (bytes !== null) {
            const parsed = readLibraryRegion(bytes);
            if (parsed.ok) {
              regionCache.set(partId, parsed.value);
              if (myReq === regionReqId && canPaintStep1Regions()) {
                regionProgress = { done: regionProgress.done + 1, total };
                paintRegionDownloadProgress();
              }
            } else {
              failed = true;
            }
          } else {
            failed = true;
          }
          remaining--;
          if (remaining > 0) return;
          if (myReq !== regionReqId) return;
          if (failed) {
            failRegion();
            return;
          }
          loadingRegion = false;
          if (!canPaintStep1Regions()) return;
          const loaded = [target, ...target.parts.map((p) => regionCache.get(p)!)];
          enterRegionReview(loaded, target, mode);
        });
      }
    };

    if (existingTarget !== undefined) {
      loadParts(existingTarget);
      return;
    }

    void loadBytes(libraryRegionUrl(id)).then((bytes) => {
      if (bytes !== null) {
        const parsed = readLibraryRegion(bytes);
        if (parsed.ok) {
          regionCache.set(id, parsed.value);
          if (myReq !== regionReqId) return;
          if (!canPaintStep1Regions()) {
            loadingRegion = false;
            return;
          }
          loadParts(parsed.value);
          return;
        }
      }
      failRegion();
    });
  };

  const openCountry = (id: string): void => {
    if (disposed || creating) return;
    regionReqId++;
    loadingRegion = false;
    const cached = countryCache.get(id);
    if (cached !== undefined) {
      countryReqId++;
      loadingCountry = false;
      selectedMap = cached;
      selectedSource = 'country';
      selectedRegion = undefined;
      selectedRegionParts = [];
      mapName = namesIn(cached, currentLanguage()).name;
      grouping = cached.regions.length > 0 ? 'regions' : 'zones';
      countryErrorId = undefined;
      step = 2;
      render();
      return;
    }
    if (loadingCountry) return;
    const myReq = ++countryReqId;
    loadingCountry = true;
    countryErrorId = undefined;
    render();
    void loadBytes(libraryCountryUrl(id)).then((bytes) => {
      if (myReq === countryReqId) loadingCountry = false;
      if (bytes !== null) {
        const parsed = readLibraryCountry(bytes);
        if (parsed.ok) {
          countryCache.set(id, parsed.value);
          if (myReq !== countryReqId || !canPaintStep1Countries()) return;
          selectedMap = parsed.value;
          selectedSource = 'country';
          selectedRegion = undefined;
          selectedRegionParts = [];
          mapName = namesIn(parsed.value, currentLanguage()).name;
          grouping = parsed.value.regions.length > 0 ? 'regions' : 'zones';
          step = 2;
          render();
          return;
        }
      }
      if (myReq !== countryReqId || !canPaintStep1Countries()) return;
      countryErrorId = id;
      render();
    });
  };

  /** Only marks the load and asks: the caller paints the loading box. */
  const loadHistoricalIndex = (): void => {
    if (loadingHistoricalIndex || disposed || creating) return;
    loadingHistoricalIndex = true;
    historicalIndexError = false;
    void loadBytes(HISTORICAL_INDEX_URL).then((bytes) => {
      loadingHistoricalIndex = false;
      const parsed = bytes === null ? undefined : readHistoricalIndex(bytes);
      if (parsed?.ok && parsed.value.maps.length > 0) {
        historicalEntries = [...parsed.value.maps].sort((a, b) => a.year - b.year);
      } else {
        historicalIndexError = true;
      }
      if (canPaintStep1Historical()) render();
    });
  };

  const enterHistoricalReview = (map: LibraryMap): void => {
    selectedMap = map;
    selectedSource = 'historical';
    selectedRegion = undefined;
    selectedRegionParts = [];
    mapName = namesIn(map, currentLanguage()).name;
    grouping = 'zones';
    const indexed = historicalEntries?.find((entry) => entry.id === map.id);
    const parsedYear = /^(\d{3,4})-/.exec(map.id);
    selectedHistoricalYear = indexed?.year ?? (parsedYear === null ? undefined : Number(parsedYear[1]));
    historicalErrorId = undefined;
    step = 2;
    render();
  };

  const openHistorical = (id: string): void => {
    if (disposed || creating) return;
    const cached = historicalCache.get(id);
    if (cached !== undefined) {
      dropHistoricalPick();
      enterHistoricalReview(cached);
      return;
    }
    const myReq = ++historicalReqId;
    loadingHistorical = true;
    historicalErrorId = undefined;
    render();
    void loadBytes(libraryHistoricalUrl(id)).then((bytes) => {
      const parsed = bytes === null ? undefined : readHistoricalMap(bytes);
      if (parsed?.ok) historicalCache.set(id, parsed.value);
      if (myReq !== historicalReqId) return;
      loadingHistorical = false;
      if (!canPaintStep1Historical()) return;
      if (parsed?.ok) {
        enterHistoricalReview(parsed.value);
        return;
      }
      historicalErrorId = id;
      render();
    });
  };

  const renderProgress = (name: string, startSlow = false): { isSlow: () => boolean; update: (stage: JobStage) => void; setStageText: (text: string) => void; setUploading: () => void; cancelBtn: HTMLButtonElement } => {
    parent.replaceChildren();
    deps.setBackAction?.(undefined);
    setOwnFileButton(false);
    renderStepper(2);
    const card = h('section', 'conv-center-card', parent);
    h('h2', 'conv-card-h2', card).textContent = fillTemplate(STRINGS.libProgressHeading, { name });
    const head = h('div', 'conv-prog-head', card);
    const stageText = h('span', '', head);
    const pctText = h('span', 'conv-prog-pct hud-num', head);
    const track = h('div', 'conv-prog-track', card);
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    const fill = h('div', 'conv-prog-fill is-moving', track);

    const slowNote = h('p', 'lib-slow-note', card);
    slowNote.setAttribute('role', 'status');
    slowNote.setAttribute('aria-live', 'polite');
    slowNote.textContent = STRINGS.libSlowConversionNote;
    slowNote.hidden = true;
    clearSlowTimer();
    // Once the screen says "En curso" it never shows a percentage again, upload included.
    let slow = startSlow;
    const showSlow = (): void => {
      slow = true;
      pctText.textContent = STRINGS.libStageInProgress;
      track.removeAttribute('aria-valuenow');
    };
    cancelSlowTimer = after(4000, () => {
      cancelSlowTimer = undefined;
      if (!disposed && creating) {
        slowNote.hidden = false;
        showSlow();
      }
    });

    const ul = h('ul', 'conv-stage-list', card);
    const rows = new Map<JobStage, { li: HTMLElement; dot: HTMLElement }>();
    for (const info of stageProgress()) {
      const li = h('li', 'is-wait', ul);
      const dot = h('span', 'conv-stage-dot', li);
      dot.textContent = STRINGS.convDotWait;
      h('span', '', li).textContent = libStageLabel(info.stage);
      rows.set(info.stage, { li, dot });
    }

    const actions = h('div', 'conv-card-actions', card);
    const cancelBtn = button(actions, STRINGS.libCancelBtn, () => {}, 'hud-btn danger');

    const update = (stage: JobStage): void => {
      const info = stageInfoOf(stage);
      const activeIdx = stageProgress().findIndex((s) => s.stage === stage);
      stageText.textContent = libStageLabel(stage);
      if (!slow) {
        pctText.textContent = `${info.pct} %`;
        track.setAttribute('aria-valuenow', String(info.pct));
      }
      fill.style.width = `${info.pct}%`;
      stageProgress().forEach((s, idx) => {
        const r = rows.get(s.stage)!;
        if (idx < activeIdx) {
          r.li.className = 'is-done';
          r.dot.textContent = STRINGS.convDotDone;
        } else if (idx === activeIdx) {
          r.li.className = 'is-active';
          r.dot.textContent = STRINGS.convDotActive;
        } else {
          r.li.className = 'is-wait';
          r.dot.textContent = STRINGS.convDotWait;
        }
      });
    };

    const setUploading = (): void => {
      clearSlowTimer();
      slowNote.hidden = true;
      fill.className = 'conv-prog-fill';
      stageText.textContent = STRINGS.libUploadingLabel;
      if (slow) showSlow();
      else {
        pctText.textContent = '100 %';
        track.setAttribute('aria-valuenow', '100');
      }
      fill.style.width = '100%';
      for (const s of stageProgress()) {
        const r = rows.get(s.stage)!;
        r.li.className = 'is-done';
        r.dot.textContent = STRINGS.convDotDone;
      }
      cancelBtn.disabled = true;
    };

    const setStageText = (text: string): void => {
      stageText.textContent = text;
    };

    update('reading');
    if (slow) showSlow();
    return { isSlow: () => slow, update, setStageText, setUploading, cancelBtn };
  };

  const renderErrors = (
    headingText: string,
    items: readonly ImportErrorItem[],
    options?: { retry?: () => void; uncertain?: boolean; signIn?: boolean },
  ): void => {
    if (disposed) return;
    parent.replaceChildren();
    const backToReview = (): void => {
      step = 2;
      render();
    };
    deps.setBackAction?.(backToReview);
    setOwnFileButton(false);
    renderStepper(2);
    const card = h('section', 'conv-err-card', parent);
    card.setAttribute('role', 'alert');
    h('h2', 'conv-err-title', card).textContent = headingText;
    const ul = h('ul', 'conv-err-list', card);
    for (const item of items) {
      const li = h('li', '', ul);
      h('strong', '', li).textContent = item.title;
      h('span', '', li).textContent = item.detail;
    }
    const note = h('p', 'import-field-hint', card);
    note.textContent = options?.uncertain === true ? STRINGS.convUploadUncertainNote : STRINGS.convErrNoQuotaNote;
    const actions = h('div', 'conv-card-actions', card);
    if (options?.uncertain === true) {
      const mapsLink = h('a', 'hud-btn', actions) as HTMLAnchorElement;
      mapsLink.setAttribute('href', '?maps=1');
      mapsLink.textContent = STRINGS.importBackMaps;
    }
    button(
      actions,
      STRINGS.libBackReviewBtn,
      backToReview,
      options?.retry === undefined && options?.signIn !== true ? 'hud-btn primary' : 'hud-btn',
    );
    if (options?.signIn === true) {
      const back = typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '?import=1';
      const link = h('a', 'hud-btn primary', actions) as HTMLAnchorElement;
      link.setAttribute('href', signInHref(deps.authBase ?? '', back));
      link.textContent = STRINGS.accountSignIn;
    } else if (options?.retry !== undefined) {
      button(actions, STRINGS.createRetry, options.retry, 'hud-btn primary');
    }
  };

  const renderFlagsFailure = (
    pkg: ConvertedPackage,
    trimmed: string,
    nameErrorEl: HTMLElement,
    slow: boolean,
    items: readonly ImportErrorItem[],
  ): void => {
    if (disposed) return;
    parent.replaceChildren();
    const backToReview = (): void => {
      step = 2;
      render();
    };
    deps.setBackAction?.(backToReview);
    setOwnFileButton(false);
    renderStepper(2);
    const card = h('section', 'conv-err-card', parent);
    card.setAttribute('role', 'alert');
    h('h2', 'conv-err-title', card).textContent = STRINGS.libFlagsFailTitle;
    const ul = h('ul', 'conv-err-list', card);
    for (const item of items) {
      const li = h('li', '', ul);
      h('strong', '', li).textContent = item.title;
      if (item.detail !== '') h('span', '', li).textContent = item.detail;
    }
    h('p', 'import-field-hint', card).textContent = STRINGS.libFlagsFailNote;
    const actions = h('div', 'conv-card-actions', card);
    button(
      actions,
      STRINGS.libFlagsContinueNoFlags,
      () => {
        uploadPackage(pkg, trimmed, nameErrorEl, slow);
      },
      'hud-btn primary',
    );
    button(actions, STRINGS.libBackReviewBtn, backToReview);
  };

  const uploadPackage = (
    pkg: ConvertedPackage,
    trimmed: string,
    nameErrorEl: HTMLElement,
    slow = false,
    flagFiles?: FlagPackageFiles,
  ): void => {
    if (disposed || creating) return;
    creating = true;
    const progress = renderProgress(trimmed, slow);
    progress.setUploading();
    const files: { name: string; bytes: Uint8Array }[] = [
      { name: 'map.json', bytes: pkg.files['map.json'] },
      { name: 'ids.png', bytes: pkg.files['ids.png'] },
      { name: 'presentation.json', bytes: flagFiles?.presentation ?? pkg.files['presentation.json'] },
    ];
    if (flagFiles !== undefined) {
      files.push({ name: 'flags.png', bytes: flagFiles.atlas });
      files.push({ name: 'provenance.json', bytes: flagFiles.provenance });
    }
    void deps.net.uploadOwnMap(trimmed, files).then((uploaded) => {
      creating = false;
      if (disposed) return;
      if (!uploaded.ok) {
        const auth = isAuthUploadOutcome(uploaded.outcome);
        renderErrors(STRINGS.convUploadErrTitle, uploadFailureItems(uploaded.outcome, uploaded.items, uploaded.retryAfter), {
          uncertain: isUncertainUploadOutcome(uploaded.outcome),
          signIn: auth,
          retry: auth ? undefined : () => uploadPackage(pkg, trimmed, nameErrorEl, false, flagFiles),
        });
        return;
      }
      savedMap = uploaded.value;
      savedStats = { territories: pkg.territories, factions: pkg.factions };
      setImportWorkDirty(false);
      step = 3;
      render();
    });
  };

  const startCreate = (nameErrorEl: HTMLElement): void => {
    if (disposed || creating || selectedMap === undefined) return;
    setImportWorkDirty(true);
    const trimmed = mapName.trim();
    if (!isValidName(trimmed) || trimmed.length > 60) {
      nameErrorEl.textContent = STRINGS.importErrBadName;
      nameErrorEl.hidden = false;
      return;
    }
    nameErrorEl.hidden = true;
    creating = true;
    countryReqId++;
    regionReqId++;
    loadingCountry = false;
    loadingRegion = false;
    flagsViewId++;

    const chosenMap = selectedMap;
    const chosenSource = selectedSource;
    const chosenRegion = selectedRegion;
    const chosenRegionParts = selectedRegionParts;
    const chosenRegionMode: LibraryRegionMode =
      chosenRegion !== undefined && selectedRegionMode === 'provinces' && !isWholeContinentRegion(chosenRegion) ? 'provinces' : 'countries';
    const chosenGrouping: 'zones' | 'regions' =
      grouping === 'regions' && chosenMap.regions.length > 0 ? 'regions' : 'zones';
    const chosenFlagsSource: LibraryFlagSource =
      chosenSource === 'invented' ? 'invented' : chosenSource === 'historical' ? 'historical' : chosenSource === 'region' ? 'region' : 'country';
    const chosenYear = chosenSource === 'historical' ? selectedHistoricalYear : undefined;
    const flagOptions = {
      source: chosenFlagsSource,
      grouping: chosenGrouping,
      ...(chosenYear === undefined ? {} : { year: chosenYear }),
    };
    const flagsWanted =
      flagsChoice &&
      libraryFlagsAllowed({
        source: chosenFlagsSource,
        ...(chosenYear === undefined ? {} : { year: chosenYear }),
      });
    const regionalCountries = flagsWanted ? regionalCountriesOf(chosenMap, flagOptions) : [];
    const catalogueReady = flagsCatalogue !== undefined && regionalDone(regionalCountries);

    let cancelled = false;
    const progress = renderProgress(trimmed);
    progress.cancelBtn.addEventListener('click', () => {
      if (cancelled) return;
      cancelled = true;
      creating = false;
      clearSlowTimer();
      deps.session.cancel();
      step = 2;
      render();
    });

    const retry = (): void => {
      if (!creating) startCreate(nameErrorEl);
    };

    const packageAndUpload = async (
      pkg: ConvertedPackage,
      catalogue: readonly CatalogueFlag[],
      slow: boolean,
    ): Promise<void> => {
      const matches = flagsWanted
        ? libraryFlagMatches(chosenMap, flagOptions, catalogue)
        : [];
      if (matches.length === 0) {
        creating = false;
        uploadPackage(pkg, trimmed, nameErrorEl, slow);
        return;
      }
      let items: ImportErrorItem[] = [];
      let files: FlagPackageFiles | undefined;
      try {
        const catById = new Map(catalogue.map((entry) => [entry.id, entry]));
        const entries = new Map<string, PreparedFlagEntry>();
        for (const match of matches) {
          if (cancelled || disposed) return;
          const item = catById.get(match.flagId);
          if (item === undefined) {
            items = [{ title: STRINGS.flagErrAtlasEncodeTitle, detail: STRINGS.flagErrAtlasEncodeDetail }];
            break;
          }
          const cell = await catalogueFlagCell(item);
          if (cancelled || disposed) return;
          if (!cell.ok) {
            items = [{ title: STRINGS.flagErrDecodeTitle, detail: STRINGS.flagErrDecodeDetail }];
            break;
          }
          entries.set(match.factionId, {
            id: item.id,
            label: displayCatalogueName(item),
            cell: cell.value,
            provenance: catalogueFlagProvenance(item),
            status: 'ok',
          });
        }
        if (items.length === 0) {
          const packaged = await packageFlags({
            session: deps.session,
            pkg,
            flags: entries,
            factions: libraryFactions(chosenMap, chosenGrouping),
          });
          if (cancelled || disposed) return;
          if (!packaged.ok) items = [...packaged.items];
          else files = packaged.files;
        }
      } catch {
        if (cancelled || disposed) return;
        items = [{ title: STRINGS.flagErrAtlasEncodeTitle, detail: STRINGS.flagErrAtlasEncodeDetail }];
      }
      if (cancelled || disposed) return;
      if (items.length > 0) {
        creating = false;
        renderFlagsFailure(pkg, trimmed, nameErrorEl, slow, items);
        return;
      }
      creating = false;
      uploadPackage(pkg, trimmed, nameErrorEl, slow, files);
    };

    const begin = (catalogue: readonly CatalogueFlag[] | undefined): void => {
      if (cancelled || disposed) return;
      const convert = (context: Blob | undefined): void => {
        const withContext = context === undefined ? {} : { context };
        const shared = { ...withContext, ...(chosenSource === 'invented' ? {} : { source: LIBRARY_SOURCE }) };
        const request =
          chosenSource === 'region' && chosenRegion !== undefined
            ? libraryRegionRequest(chosenRegionParts, chosenRegion.id, { name: trimmed, mode: chosenRegionMode, ...shared })
            : chosenSource === 'historical'
              ? historicalLibraryRequest(chosenMap, { name: trimmed, ...withContext })
              : libraryRequest(chosenMap, { name: trimmed, grouping: chosenGrouping, ...shared });
        void deps.session
          .run(request, (stage) => {
            if (!cancelled && !disposed) progress.update(stage);
          })
          .then((res) => {
            if (cancelled || disposed) return;
            clearSlowTimer();
            if (!res.ok) {
              creating = false;
              if (res.problem === 'cancelled') {
                step = 2;
                render();
                return;
              }
              renderErrors(STRINGS.convErrTitle, jobFailureItems(res), { retry });
              return;
            }
            const pkg = res.package;
            if (catalogue === undefined) {
              creating = false;
              uploadPackage(pkg, trimmed, nameErrorEl, progress.isSlow());
              return;
            }
            void packageAndUpload(pkg, catalogue, progress.isSlow());
          });
      };

      // Maps with sea were placed expecting their grey neighbours: never convert them without the shared file.
      if ((chosenMap.seas ?? []).length === 0) {
        convert(undefined);
        return;
      }
      void loadContext(loadBytes).then((context) => {
        if (cancelled || disposed) return;
        if (context === null) {
          clearSlowTimer();
          creating = false;
          renderErrors(STRINGS.convErrTitle, [{ title: STRINGS.libLoadError, detail: '' }], { retry });
          return;
        }
        convert(context);
      });
    };

    if (flagsWanted && !catalogueReady && !flagsCatalogueFailed) {
      // FR-990: Create waits for the catalogue; a failed load returns to the review with a clear notice.
      progress.setStageText(STRINGS.libFlagsLoading);
      void ensureCatalogue(regionalCountries).then((items) => {
        if (cancelled || disposed) return;
        if (items === undefined) {
          creating = false;
          clearSlowTimer();
          step = 2;
          render();
          return;
        }
        progress.update('reading');
        begin(items);
      });
      return;
    }
    begin(flagsWanted && !flagsCatalogueFailed ? combinedCatalogue() : undefined);
  };

  const renderGuide = (): void => {
    parent.replaceChildren();
    const leaveGuide = (): void => {
      inspectReqId++;
      if (guideOpening) {
        guideOpening = false;
        deps.session.cancel();
      }
      setImportWorkDirty(false);
      showingGuide = false;
      guideError = '';
      render();
    };
    deps.setBackAction?.(leaveGuide);
    setOwnFileButton(true);
    const panel = h('main', 'import-panel', parent);
    const body = h('div', 'lib-body', panel);
    h('h2', 'lib-side-heading', body).textContent = STRINGS.libGuideHeading;

    const list = h('ol', 'lib-guide-list', body);

    const step1 = h('li', 'lib-guide-step', list);
    const head1 = h('div', 'lib-guide-head', step1);
    h('span', 'lib-guide-num', head1).textContent = '1';
    h('span', '', head1).textContent = STRINGS.libGuideStep1Title;
    h('p', '', step1).textContent = STRINGS.libGuideStep1Body;

    const step2 = h('li', 'lib-guide-step', list);
    const head2 = h('div', 'lib-guide-head', step2);
    h('span', 'lib-guide-num', head2).textContent = '2';
    h('span', '', head2).textContent = STRINGS.libGuideStep2Title;
    const p2 = h('p', '', step2);
    p2.append(STRINGS.libGuideStep2Prefix);
    const geoLink = h('a', '', p2) as HTMLAnchorElement;
    geoLink.setAttribute('href', GUIDE_GEOBOUNDARIES_URL);
    geoLink.setAttribute('target', '_blank');
    geoLink.setAttribute('rel', 'noopener noreferrer');
    geoLink.textContent = STRINGS.libGuideGeoBoundaries;
    p2.append(STRINGS.libGuideStep2Middle);
    const azLink = h('a', '', p2) as HTMLAnchorElement;
    azLink.setAttribute('href', GUIDE_AZGAAR_URL);
    azLink.setAttribute('target', '_blank');
    azLink.setAttribute('rel', 'noopener noreferrer');
    azLink.textContent = STRINGS.libGuideAzgaar;
    p2.append(STRINGS.libGuideStep2Suffix);

    const step3 = h('li', 'lib-guide-step', list);
    const head3 = h('div', 'lib-guide-head', step3);
    h('span', 'lib-guide-num', head3).textContent = '3';
    h('span', '', head3).textContent = STRINGS.libGuideStep3Title;
    h('p', '', step3).textContent = STRINGS.libGuideStep3Body;

    const errBox = h('div', 'import-alert', body);
    errBox.setAttribute('role', 'alert');
    errBox.textContent = guideError;
    errBox.hidden = guideError === '';

    const drop = h('div', 'import-file-drop', body);
    const info = h('div', 'import-file-info', drop);
    h('span', 'import-file-name', info).textContent = guideFile !== undefined ? guideFile.name : STRINGS.libGuideEmptyName;
    h('span', 'import-file-sub', info).textContent = STRINGS.libGuideEmptySub;
    const input = h('input', '', drop) as HTMLInputElement;
    input.type = 'file';
    input.accept = '.geojson,.json,application/geo+json,application/json';
    input.hidden = true;
    input.addEventListener('change', () => {
      const picked = input.files?.[0];
      if (picked === undefined) return;
      const refused = refuseFile({ name: picked.name, size: picked.size });
      if (refused !== undefined) {
        guideFile = undefined;
        guideError = refused.problem === 'image-not-supported' ? STRINGS.importErrImage : STRINGS.impErrTitleFileLarge;
        renderGuide();
        return;
      }
      guideFile = picked;
      guideError = '';
      setImportWorkDirty(true);
      renderGuide();
    });
    button(drop, STRINGS.libGuidePickBtn, () => input.click(), 'hud-btn primary');

    const footer = h('div', 'lib-panel-footer', panel);
    button(footer, STRINGS.libGuideBackBtn, leaveGuide);
    const openBtn = button(
      footer,
      guideOpening ? STRINGS.libGuideOpening : STRINGS.libGuideOpenBtn,
      () => {
        if (disposed || guideOpening) return;
        if (guideFile === undefined) {
          handOff();
          return;
        }
        const myInspect = ++inspectReqId;
        guideOpening = true;
        openBtn.disabled = true;
        openBtn.textContent = STRINGS.libGuideOpening;
        const picked = guideFile;
        void deps.session.run({ job: 'inspect', file: picked, name: picked.name }).then((res) => {
          if (disposed || !showingGuide || myInspect !== inspectReqId) return;
          guideOpening = false;
          if (!res.ok) {
            if (res.problem === 'cancelled') {
              renderGuide();
              return;
            }
            guideError = STRINGS.importErrInspect;
            renderGuide();
            return;
          }
          const suggested = suggestImportState(picked.name, res.summary);
          handOff({ file: picked, summary: res.summary, state: suggested });
        });
      },
      'hud-btn primary',
    );
    openBtn.disabled = guideOpening;
  };

  const renderStep1 = (focusTarget?: string): void => {
    if (disposed) return;
    parent.replaceChildren();
    deps.setBackAction?.(undefined);
    setOwnFileButton(true);
    renderStepper(1);

    const panel = h('main', 'import-panel', parent);
    const tabs = h('div', 'lib-tabs', panel);
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', STRINGS.libTabsLabel);

    const switchTab = (next: LibraryTab, refocus = false): void => {
      if (activeTab === next) return;
      countryReqId++;
      regionReqId++;
      loadingCountry = false;
      loadingRegion = false;
      regionError = undefined;
      dropHistoricalPick();
      historicalErrorId = undefined;
      activeTab = next;
      renderStep1(refocus ? `tab-${next}` : undefined);
    };

    const tabLabels: Record<LibraryTab, string> = {
      countries: STRINGS.libTabCountries,
      regions: STRINGS.libTabRegions,
      historical: STRINGS.libTabHistorical,
      invented: STRINGS.libTabInvented,
    };
    const onTabKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft' || ev.key === 'Home' || ev.key === 'End') {
        ev.preventDefault();
        const idx = TAB_ORDER.indexOf(activeTab);
        const next =
          ev.key === 'Home'
            ? TAB_ORDER[0]!
            : ev.key === 'End'
              ? TAB_ORDER[TAB_ORDER.length - 1]!
              : ev.key === 'ArrowRight'
                ? TAB_ORDER[(idx + 1) % TAB_ORDER.length]!
                : TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]!;
        switchTab(next, true);
      }
    };

    for (const id of TAB_ORDER) {
      const tab = button(tabs, tabLabels[id], () => switchTab(id), 'lib-tab');
      tab.id = `lib-tab-${id}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(activeTab === id));
      tab.setAttribute('aria-controls', `lib-pane-${id}`);
      tab.tabIndex = activeTab === id ? 0 : -1;
      tab.addEventListener('keydown', onTabKey);
      if (focusTarget === `tab-${id}`) tab.focus?.();
    }

    if (activeTab === 'countries') {
      const pane = h('section', 'lib-body', panel);
      pane.id = 'lib-pane-countries';
      pane.setAttribute('role', 'tabpanel');
      pane.setAttribute('aria-labelledby', 'lib-tab-countries');

      if (loadingIndex) {
        loadingBox(pane, STRINGS.libLoading);
        return;
      }

      if (indexError) {
        const alert = h('div', 'import-alert lib-error-row', pane);
        alert.setAttribute('role', 'alert');
        h('span', '', alert).textContent = STRINGS.libLoadError;
        button(alert, STRINGS.createRetry, loadIndex, 'hud-btn');
        return;
      }

      if (loadingCountry) {
        loadingBox(pane, STRINGS.libLoadingCountry);
        return;
      }

      if (countryErrorId !== undefined) {
        const retryId = countryErrorId;
        const alert = h('div', 'import-alert lib-error-row', pane);
        alert.setAttribute('role', 'alert');
        h('span', '', alert).textContent = STRINGS.libLoadError;
        button(alert, STRINGS.createRetry, () => openCountry(retryId), 'hud-btn');
      }

      const listEntries = countries ?? [];
      const searchField = h('div', 'import-field', pane);
      const searchLbl = h('label', '', searchField) as HTMLLabelElement;
      searchLbl.htmlFor = 'lib-search-countries';
      searchLbl.textContent = STRINGS.libSearchLabel;
      const searchInput = h('input', 'hud-input', searchField) as HTMLInputElement;
      searchInput.id = 'lib-search-countries';
      searchInput.type = 'search';
      searchInput.placeholder = STRINGS.libSearchPlaceholder;
      searchInput.autocomplete = 'off';
      searchInput.value = searchQuery;

      const featuredWrap = h('div', 'lib-card-grid', pane);
      const listWrap = h('ul', 'lib-catalog', pane);
      listWrap.setAttribute('aria-label', STRINGS.libCountryListLabel);
      const emptyBox = h('div', 'import-notice', pane);
      emptyBox.textContent = STRINGS.libEmptySearch;

      const featuredCanvases = new Map<string, HTMLCanvasElement>();
      const fillCountries = (): void => {
        const q = searchQuery.trim();
        featuredWrap.replaceChildren();
        listWrap.replaceChildren();
        featuredCanvases.clear();

        if (q === '') {
          const featured = FEATURED_COUNTRY_IDS.map((id) => listEntries.find((e) => e.id === id)).filter(
            (e): e is LibraryIndexEntry => e !== undefined,
          );
          featuredWrap.hidden = featured.length === 0;
          for (const entry of featured) {
            const card = button(featuredWrap, '', () => openCountry(entry.id), 'lib-card');
            card.dataset.countryId = entry.id;
            const thumb = h('canvas', 'lib-card-thumb', card) as HTMLCanvasElement;
            thumb.width = 320;
            thumb.height = 200;
            thumb.setAttribute('aria-hidden', 'true');
            featuredCanvases.set(entry.id, thumb);
            const body = h('div', 'lib-card-body', card);
            h('span', 'lib-card-name', body).textContent = namesIn(entry, currentLanguage()).name;
            h('span', 'lib-card-meta hud-num', body).textContent = formatEntryMeta(entry);
          }

          const lang = currentLanguage();
          const rest = filterNonFeatured(listEntries).sort((a, b) => namesIn(a, lang).name.localeCompare(namesIn(b, lang).name, lang));
          listWrap.hidden = rest.length === 0;
          emptyBox.hidden = true;
          for (const entry of rest) {
            const li = h('li', '', listWrap);
            const row = button(li, '', () => openCountry(entry.id), 'lib-catalog-row');
            row.dataset.countryId = entry.id;
            h('span', 'lib-catalog-name', row).textContent = namesIn(entry, lang).name;
            h('span', 'lib-catalog-meta hud-num', row).textContent = formatEntryMeta(entry);
          }
          fetchFeaturedThumbs(listEntries, featuredCanvases);
        } else {
          featuredWrap.hidden = true;
          const matches = searchLibraryCountries(listEntries, q);
          listWrap.hidden = matches.length === 0;
          emptyBox.hidden = matches.length > 0;
          for (const entry of matches) {
            const li = h('li', '', listWrap);
            const row = button(li, '', () => openCountry(entry.id), 'lib-catalog-row');
            row.dataset.countryId = entry.id;
            h('span', 'lib-catalog-name', row).textContent = namesIn(entry, currentLanguage()).name;
            h('span', 'lib-catalog-meta hud-num', row).textContent = formatEntryMeta(entry);
          }
        }
      };

      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value;
        fillCountries();
      });

      fillCountries();
      if (countries === undefined && !loadingIndex && !indexError) {
        loadIndex();
      }
      return;
    }

    if (activeTab === 'regions') {
      const pane = h('section', 'lib-body', panel);
      pane.id = 'lib-pane-regions';
      pane.setAttribute('role', 'tabpanel');
      pane.setAttribute('aria-labelledby', 'lib-tab-regions');

      if (loadingIndex) {
        loadingBox(pane, STRINGS.libLoading);
        return;
      }

      if (indexError) {
        errorRow(pane, STRINGS.libLoadError, STRINGS.createRetry, loadIndex);
        return;
      }

      if (loadingRegion) {
        const box = h('div', 'lib-loading-box', pane);
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        regionLoadingLabelEl = h('div', '', box);
        const bar = h('div', 'lib-prog-bar', box);
        regionLoadingFillEl = h('i', '', bar);
        paintRegionDownloadProgress();
        button(
          box,
          STRINGS.libCancelBtn,
          () => {
            regionReqId++;
            loadingRegion = false;
            regionError = undefined;
            regionLoadingLabelEl = undefined;
            regionLoadingFillEl = undefined;
            renderStep1();
          },
          'hud-btn',
        );
        return;
      }
      regionLoadingLabelEl = undefined;
      regionLoadingFillEl = undefined;

      const allRegions = regions ?? [];
      if (regions !== undefined && allRegions.length === 0) {
        const alert = h('div', 'import-alert lib-error-row', pane);
        alert.setAttribute('role', 'alert');
        h('span', '', alert).textContent = STRINGS.libRegionsUnavailable;
        button(alert, STRINGS.libRegionsReload, loadIndex, 'hud-btn');
        return;
      }

      let regionErrorAlert: HTMLElement | undefined;
      const clearRegionError = (): void => {
        regionError = undefined;
        if (regionErrorAlert !== undefined) {
          regionErrorAlert.hidden = true;
        }
      };

      if (regionError !== undefined) {
        const retry = regionError;
        regionErrorAlert = errorRow(
          pane,
          fillTemplate(STRINGS.libRegionLoadError, { name: retry.name }),
          STRINGS.createRetry,
          () => openRegion(retry.id, retry.mode),
        );
      }

      const conts = continentsOf(allRegions);
      if (selectedContinent === '' || !conts.includes(selectedContinent)) {
        selectedContinent = conts[0] ?? '';
      }

      const searchField = h('div', 'import-field', pane);
      const searchLbl = h('label', '', searchField) as HTMLLabelElement;
      searchLbl.htmlFor = 'lib-search-regions';
      searchLbl.textContent = STRINGS.libSearchRegionsLabel;
      const searchInput = h('input', 'hud-input', searchField) as HTMLInputElement;
      searchInput.id = 'lib-search-regions';
      searchInput.type = 'search';
      searchInput.placeholder = STRINGS.libSearchRegionsPlaceholder;
      searchInput.autocomplete = 'off';
      searchInput.value = regionSearchQuery;

      const contBar = h('div', 'reg-continents', pane);
      contBar.setAttribute('role', 'group');
      contBar.setAttribute('aria-label', STRINGS.libContinentsLabel);

      const cardsWrap = h('div', 'lib-card-grid reg-cards-grid', pane);
      const emptyBox = h('div', 'import-notice', pane);
      emptyBox.textContent = STRINGS.libEmptyRegionsSearch;

      const announcer = h('div', 'lib-sr-only', pane);
      announcer.setAttribute('role', 'status');
      announcer.setAttribute('aria-live', 'polite');

      const { panel: modePanel, heading: modeTitle, note: modeNote } = pickPanel(pane, 'lib-reg-mode');
      modeNote.textContent = STRINGS.libRegionWholeNote;

      const modeGrid = h('div', 'reg-mode-grid', modePanel);
      modeGrid.setAttribute('role', 'group');
      modeGrid.setAttribute('aria-label', STRINGS.libRegionModeLabel);

      panelContinue(modePanel, 'lib-reg-continue', () => {
        if (selectedRegionId === '') return;
        openRegion(selectedRegionId, selectedRegionMode);
      });

      const cardThumbs = new Map<string, { img: HTMLImageElement; hasProvinces: boolean }>();
      const thumbMode = (id: string): LibraryRegionMode =>
        id === selectedRegionId && selectedRegionMode === 'provinces' && cardThumbs.get(id)?.hasProvinces === true
          ? 'provinces'
          : 'countries';
      /** The chosen card shows its mode; the provinces picture is swapped in only once it has loaded. */
      const paintThumbs = (): void => {
        for (const [id, { img }] of cardThumbs) {
          const mode = thumbMode(id);
          const url = libraryRegionThumbUrl(id, mode);
          if (img.getAttribute('src') === url) continue;
          if (mode === 'countries') {
            img.setAttribute('src', url);
            continue;
          }
          const probe = document.createElement('img');
          probe.addEventListener('load', () => {
            if (thumbMode(id) === 'provinces') img.setAttribute('src', url);
          });
          probe.setAttribute('src', url);
        }
      };

      const renderModePanel = (visible: readonly LibraryRegionIndexEntry[]): void => {
        const entry = visible.find((r) => r.id === selectedRegionId);
        if (entry === undefined) {
          modePanel.hidden = true;
          return;
        }
        modePanel.hidden = false;
        modeTitle.textContent = namesIn(entry, currentLanguage()).name;
        const whole = isWholeContinentEntry(entry);
        if (whole) selectedRegionMode = 'countries';
        modeNote.hidden = !whole;
        modeGrid.className = whole ? 'reg-mode-grid is-single' : 'reg-mode-grid';
        modeGrid.replaceChildren();

        const btnCountries = button(
          modeGrid,
          '',
          () => {
            selectedRegionMode = 'countries';
            btnCountries.setAttribute('aria-pressed', 'true');
            btnProvinces?.setAttribute('aria-pressed', 'false');
            paintThumbs();
          },
          'lib-radio-card',
        );
        btnCountries.id = 'lib-reg-mode-countries';
        btnCountries.setAttribute('aria-pressed', String(selectedRegionMode === 'countries'));
        h('span', 'lib-radio-title', btnCountries).textContent = STRINGS.libRegionModeCountriesTitle;
        h('span', 'lib-radio-sub hud-num', btnCountries).textContent = fillTemplate(STRINGS.libRegionModeSub, {
          count: entry.modes.countries,
          time: formatApproxDuration(entry.modes.countries),
        });

        let btnProvinces: HTMLButtonElement | undefined;
        if (!whole && entry.modes.provinces !== undefined) {
          const provCount = entry.modes.provinces;
          btnProvinces = button(
            modeGrid,
            '',
            () => {
              selectedRegionMode = 'provinces';
              btnCountries.setAttribute('aria-pressed', 'false');
              btnProvinces?.setAttribute('aria-pressed', 'true');
              paintThumbs();
            },
            'lib-radio-card',
          );
          btnProvinces.id = 'lib-reg-mode-provinces';
          btnProvinces.setAttribute('aria-pressed', String(selectedRegionMode === 'provinces'));
          h('span', 'lib-radio-title', btnProvinces).textContent = STRINGS.libRegionModeProvincesTitle;
          h('span', 'lib-radio-sub hud-num', btnProvinces).textContent = fillTemplate(STRINGS.libRegionModeSub, {
            count: provCount,
            time: formatApproxDuration(provCount),
          });
        }
      };

      const continentButtons = new Map<string, HTMLButtonElement>();
      for (const cont of conts) {
        const btn = button(
          contBar,
          cont,
          () => {
            clearRegionError();
            selectedContinent = cont;
            fillRegions(false);
          },
          'reg-cont-btn',
        );
        btn.dataset.continent = cont;
        btn.setAttribute('aria-pressed', String(cont === selectedContinent));
        continentButtons.set(cont, btn);
      }

      const updateContinents = (hideBar: boolean): void => {
        contBar.hidden = hideBar || conts.length === 0;
        if (contBar.hidden) return;
        for (const [cont, btn] of continentButtons) {
          btn.setAttribute('aria-pressed', String(cont === selectedContinent));
        }
      };

      const fillRegions = (scrollModeOnPick: boolean): void => {
        const q = regionSearchQuery.trim();
        updateContinents(q !== '');
        const visible =
          q === ''
            ? regionsInContinent(allRegions, selectedContinent)
            : searchLibraryRegions(allRegions, q);

        cardsWrap.replaceChildren();
        cardThumbs.clear();
        if (visible.length === 0) {
          cardsWrap.hidden = true;
          emptyBox.hidden = false;
          modePanel.hidden = true;
          return;
        }
        cardsWrap.hidden = false;
        emptyBox.hidden = true;

        if (!visible.some((r) => r.id === selectedRegionId)) {
          selectedRegionId = visible[0]!.id;
          if (isWholeContinentEntry(visible[0]!)) selectedRegionMode = 'countries';
        }

        const cardButtons = new Map<string, HTMLButtonElement>();
        for (const entry of visible) {
          const { card, thumb } = pictureCard(cardsWrap, {
            thumbUrl: libraryRegionThumbUrl(entry.id, 'countries'),
            name: namesIn(entry, currentLanguage()).name,
            meta: formatRegionCardMeta(entry),
            pressed: entry.id === selectedRegionId,
            onPick: () => {
              clearRegionError();
              selectedRegionId = entry.id;
              if (isWholeContinentEntry(entry)) selectedRegionMode = 'countries';
              for (const [cid, cbtn] of cardButtons) {
                cbtn.setAttribute('aria-pressed', String(cid === selectedRegionId));
              }
              renderModePanel(visible);
              paintThumbs();
              if (isPhoneViewport()) {
                const modeNames = isWholeContinentEntry(entry)
                  ? STRINGS.libRegionModeCountriesTitle
                  : `${STRINGS.libRegionModeCountriesTitle}, ${STRINGS.libRegionModeProvincesTitle}`;
                announcer.textContent = fillTemplate(STRINGS.libRegionModeAnnounce, {
                  name: namesIn(entry, currentLanguage()).name,
                  text: modeNames,
                });
                revealPanel(modePanel);
              }
            },
          });
          card.dataset.regionId = entry.id;
          cardButtons.set(entry.id, card);
          cardThumbs.set(entry.id, { img: thumb, hasProvinces: !isWholeContinentEntry(entry) });
        }

        renderModePanel(visible);
        paintThumbs();
        if (scrollModeOnPick && isPhoneViewport()) revealPanel(modePanel);
      };

      searchInput.addEventListener('input', () => {
        regionSearchQuery = searchInput.value;
        fillRegions(false);
      });

      fillRegions(false);
      if (regions === undefined && !loadingIndex && !indexError) {
        loadIndex();
      }
      return;
    }

    if (activeTab === 'historical') {
      renderHistoricalPane(panel);
      return;
    }

    // Tab 4: Invented maps (no seed label or field!)
    const pane = h('section', 'lib-body', panel);
    pane.id = 'lib-pane-invented';
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', 'lib-tab-invented');

    const bar = h('div', 'lib-inv-bar', pane);
    const countField = h('div', 'import-field', bar);
    h('span', 'import-field-lbl', countField).textContent = STRINGS.libInvCountLabel;
    const countGroup = h('div', 'lib-inv-counts hud-num', countField);
    countGroup.setAttribute('role', 'group');
    countGroup.setAttribute('aria-label', STRINGS.libInvCountLabel);

    for (const c of INVENTED_COUNTS) {
      const choice = button(
        countGroup,
        String(c),
        () => {
          if (invCount === c) return;
          invCount = c;
          invMap = inventedMap(invSeed, invCount);
          renderStep1(`count-${c}`);
        },
        'lib-inv-count-btn',
      );
      choice.setAttribute('aria-pressed', String(invCount === c));
      choice.dataset.count = String(c);
      if (focusTarget === `count-${c}`) choice.focus?.();
    }

    const rerollBtn = button(
      bar,
      STRINGS.libInvReroll,
      () => {
        invSeed = nextSeed();
        invMap = inventedMap(invSeed, invCount);
        renderStep1('reroll');
      },
      'hud-btn',
    );
    if (focusTarget === 'reroll') rerollBtn.focus?.();

    const stage = h('div', 'lib-canvas-stage lib-inv-stage', pane);
    const canvas = h('canvas', '', stage) as HTMLCanvasElement;
    canvas.width = 1000;
    canvas.height = 420;
    canvas.setAttribute('aria-label', STRINGS.libInvPreviewLabel);
    const drawn = drawLibraryMapPreview(canvas, invMap, 'zones', 22);

    const foot = h('div', 'lib-canvas-foot', pane);
    const hoverEl = h('span', '', foot);
    h('span', 'hud-num', foot).textContent = fillTemplate(STRINGS.libInvTerritoriesCount, { count: invMap.zones.length });

    canvas.addEventListener('pointermove', (ev) => {
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const x = ((ev.clientX - r.left) / r.width) * canvas.width;
      const y = ((ev.clientY - r.top) / r.height) * canvas.height;
      hoverEl.textContent = zoneNameAt(drawn, x, y);
    });
    canvas.addEventListener('pointerleave', () => {
      hoverEl.textContent = '';
    });

    const actions = h('div', 'lib-center-btn', pane);
    button(
      actions,
      STRINGS.libInvUseBtn,
      () => {
        countryReqId++;
        regionReqId++;
        loadingCountry = false;
        loadingRegion = false;
        selectedMap = invMap;
        selectedSource = 'invented';
        selectedRegion = undefined;
        selectedRegionParts = [];
        mapName = fillTemplate(STRINGS.libInvDefaultName, { count: invMap.zones.length });
        grouping = 'zones';
        step = 2;
        render();
      },
      'hud-btn primary',
    );
  };

  const renderHistoricalPane = (panel: HTMLElement): void => {
    const pane = h('section', 'lib-body', panel);
    pane.id = 'lib-pane-historical';
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', 'lib-tab-historical');

    if (historicalIndexError) {
      errorRow(pane, STRINGS.libLoadError, STRINGS.createRetry, () => {
        loadHistoricalIndex();
        renderStep1();
      });
      return;
    }

    if (historicalEntries === undefined) {
      loadingBox(pane, STRINGS.libLoading);
      return;
    }

    if (loadingHistorical) {
      const box = loadingBox(pane, STRINGS.libLoadingCountry);
      button(
        box,
        STRINGS.libCancelBtn,
        () => {
          dropHistoricalPick();
          renderStep1();
        },
        'hud-btn',
      );
      return;
    }

    let errorAlert: HTMLElement | undefined;
    if (historicalErrorId !== undefined) {
      const retryId = historicalErrorId;
      errorAlert = errorRow(pane, STRINGS.libLoadError, STRINGS.createRetry, () => openHistorical(retryId));
    }

    const entries = historicalEntries;
    if (!entries.some((entry) => entry.id === selectedHistoricalId)) selectedHistoricalId = entries[0]!.id;

    const grid = h('div', 'lib-card-grid reg-cards-grid', pane);
    const { panel: chosen, heading, note } = pickPanel(pane, 'lib-hist');
    chosen.setAttribute('aria-describedby', 'lib-hist-note');
    note.id = 'lib-hist-note';
    note.className = 'reg-mode-note hud-num';
    const paintChosen = (): void => {
      const entry = entries.find((item) => item.id === selectedHistoricalId)!;
      heading.textContent = namesIn(entry, currentLanguage()).name;
      note.textContent = fillTemplate(STRINGS.libRegionStats, { count: entry.zones, time: formatApproxDuration(entry.zones) });
    };

    const cards = new Map<string, HTMLButtonElement>();
    for (const entry of entries) {
      const { card } = pictureCard(grid, {
        thumbUrl: libraryHistoricalThumbUrl(entry.id),
        name: namesIn(entry, currentLanguage()).name,
        meta: fillTemplate(STRINGS.libGroupZonesSub, { count: entry.zones }),
        pressed: entry.id === selectedHistoricalId,
        onPick: () => {
          historicalErrorId = undefined;
          if (errorAlert !== undefined) errorAlert.hidden = true;
          selectedHistoricalId = entry.id;
          for (const [id, other] of cards) other.setAttribute('aria-pressed', String(id === entry.id));
          paintChosen();
          if (isPhoneViewport()) revealPanel(chosen);
        },
      });
      card.dataset.historicalId = entry.id;
      cards.set(entry.id, card);
    }

    paintChosen();
    panelContinue(chosen, 'lib-hist-continue', () => openHistorical(selectedHistoricalId));
  };

  const renderStep2 = (): void => {
    if (selectedMap === undefined) {
      step = 1;
      renderStep1();
      return;
    }
    let currentMap = selectedMap;
    const isRegion = selectedSource === 'region' && selectedRegion !== undefined;
    const currentRegion = selectedRegion;
    const isHistorical = selectedSource === 'historical';
    let activeGrouping: 'zones' | 'regions' =
      !isRegion && grouping === 'regions' && currentMap.regions.length > 0 ? 'regions' : 'zones';
    const flagsView = ++flagsViewId;
    let refreshFlags: () => void = () => {};

    parent.replaceChildren();
    deps.setBackAction?.(backToChoose);
    setOwnFileButton(false);
    renderStepper(2, backToChoose);

    const panel = h('main', 'import-panel', parent);
    const split = h('div', 'lib-split', panel);

    const canvasCol = h('div', 'lib-canvas-col', split);
    const stage = h('div', 'lib-canvas-stage', canvasCol);
    const canvas = h('canvas', '', stage) as HTMLCanvasElement;
    canvas.width = 800;
    canvas.height = 520;
    canvas.setAttribute('aria-label', STRINGS.libPreviewLabel);
    let drawn = drawLibraryMapPreview(canvas, currentMap, activeGrouping, 20, isHistorical);

    const foot = h('div', 'lib-canvas-foot', canvasCol);
    const hoverEl = h('span', '', foot);
    const countPlayable = (map: LibraryMap): number => {
      const excludedSet = new Set(map.exclude);
      return map.zones.filter((z) => !excludedSet.has(z.key)).length;
    };
    const statsEl = h('span', 'hud-num', foot);
    const updateStats = (map: LibraryMap, g: 'zones' | 'regions'): void => {
      const playable = countPlayable(map);
      if (isRegion || isHistorical) {
        statsEl.textContent = fillTemplate(STRINGS.libRegionStats, {
          count: playable,
          time: formatApproxDuration(playable),
        });
      } else {
        const fCount = g === 'regions' && map.regions.length > 0 ? map.regions.length : playable;
        statsEl.textContent = fillTemplate(STRINGS.libPreviewStats, { count: playable, total: fCount });
      }
    };
    updateStats(currentMap, activeGrouping);

    canvas.addEventListener('pointermove', (ev) => {
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const x = ((ev.clientX - r.left) / r.width) * canvas.width;
      const y = ((ev.clientY - r.top) / r.height) * canvas.height;
      hoverEl.textContent = zoneNameAt(drawn, x, y);
    });
    canvas.addEventListener('pointerleave', () => {
      hoverEl.textContent = '';
    });

    const side = h('aside', 'lib-side', split);
    h('h2', 'lib-side-heading', side).textContent =
      selectedSource === 'invented' ? STRINGS.libReviewHeading : namesIn(currentMap, currentLanguage()).name;

    const nameField = h('div', 'import-field', side);
    const nameLbl = h('label', '', nameField) as HTMLLabelElement;
    nameLbl.htmlFor = 'lib-map-name';
    nameLbl.textContent = STRINGS.libNameLabel;
    const nameInput = h('input', 'hud-input', nameField) as HTMLInputElement;
    nameInput.id = 'lib-map-name';
    nameInput.type = 'text';
    nameInput.maxLength = 60;
    nameInput.value = mapName;
    nameInput.addEventListener('input', () => {
      mapName = nameInput.value;
      setImportWorkDirty(true);
    });

    const nameErr = h('div', 'import-alert', side);
    nameErr.setAttribute('role', 'alert');
    nameErr.hidden = true;

    const excludedEl = h('p', 'lib-excluded-line', side);
    const updateExcluded = (map: LibraryMap): void => {
      const excluded = leftOutNames(map, isRegion ? selectedRegionParts : [], selectedRegion?.id);
      excludedEl.hidden = excluded.length === 0;
      excludedEl.textContent = excluded.length > 0 ? fillTemplate(STRINGS.libExcludedLine, { names: excluded.join(', ') }) : '';
    };

    if (isRegion && currentRegion !== undefined) {
      const whole = isWholeContinentRegion(currentRegion);
      if (whole) selectedRegionMode = 'countries';

      const grpField = h('div', 'import-field', side);
      h('span', 'import-field-lbl', grpField).textContent = STRINGS.libRegionModeLabel;
      const grpStack = h('div', 'lib-group-stack', grpField);
      grpStack.setAttribute('role', 'group');
      grpStack.setAttribute('aria-label', STRINGS.libRegionModeLabel);

      const countriesMap = regionLibraryMap(selectedRegionParts, currentRegion.id, 'countries');
      const countriesCount = countPlayable(countriesMap);

      const setRegionMode = (next: LibraryRegionMode): void => {
        if (next === 'provinces' && whole) return;
        setImportWorkDirty(true);
        const regionName = namesIn(currentRegion, currentLanguage()).name;
        const prevDefault = regionDefaultName(regionName, selectedRegionMode);
        selectedRegionMode = next;
        const nextMap = next === 'countries' ? countriesMap : regionLibraryMap(selectedRegionParts, currentRegion.id, 'provinces');
        currentMap = nextMap;
        selectedMap = nextMap;
        if (mapName.trim() === prevDefault) {
          mapName = regionDefaultName(regionName, next);
          nameInput.value = mapName;
        }
        grpCountries.setAttribute('aria-pressed', String(next === 'countries'));
        if (grpProvinces !== undefined) grpProvinces.setAttribute('aria-pressed', String(next === 'provinces'));
        drawn = drawLibraryMapPreview(canvas, nextMap, 'zones', 20);
        updateStats(nextMap, 'zones');
        updateExcluded(nextMap);
        refreshFlags();
      };

      const grpCountries = button(grpStack, '', () => setRegionMode('countries'), 'lib-radio-card');
      grpCountries.id = 'lib-grp-countries';
      grpCountries.setAttribute('aria-pressed', String(selectedRegionMode === 'countries'));
      h('span', 'lib-radio-title', grpCountries).textContent = STRINGS.libRegionModeCountriesTitle;
      h('span', 'lib-radio-sub hud-num', grpCountries).textContent = fillTemplate(STRINGS.libRegionModeSub, {
        count: countriesCount,
        time: formatApproxDuration(countriesCount),
      });

      let grpProvinces: HTMLButtonElement | undefined;
      if (!whole) {
        const provincesMap = regionLibraryMap(selectedRegionParts, currentRegion.id, 'provinces');
        const provincesCount = countPlayable(provincesMap);
        grpProvinces = button(grpStack, '', () => setRegionMode('provinces'), 'lib-radio-card');
        grpProvinces.id = 'lib-grp-provinces';
        grpProvinces.setAttribute('aria-pressed', String(selectedRegionMode === 'provinces'));
        h('span', 'lib-radio-title', grpProvinces).textContent = STRINGS.libRegionModeProvincesTitle;
        h('span', 'lib-radio-sub hud-num', grpProvinces).textContent = fillTemplate(STRINGS.libRegionModeSub, {
          count: provincesCount,
          time: formatApproxDuration(provincesCount),
        });
      }
    } else if (!isHistorical) {
      const playableCount = countPlayable(currentMap);
      const grpField = h('div', 'import-field', side);
      h('span', 'import-field-lbl', grpField).textContent = STRINGS.libGroupingLabel;
      const grpStack = h('div', 'lib-group-stack', grpField);
      grpStack.setAttribute('role', 'group');
      grpStack.setAttribute('aria-label', STRINGS.libGroupingLabel);

      const grpZones = button(grpStack, '', () => setGrouping('zones'), 'lib-radio-card');
      grpZones.id = 'lib-grp-zones';
      grpZones.setAttribute('aria-pressed', String(activeGrouping === 'zones'));
      h('span', 'lib-radio-title', grpZones).textContent = STRINGS.libGroupZonesTitle;
      h('span', 'lib-radio-sub hud-num', grpZones).textContent = fillTemplate(STRINGS.libGroupZonesSub, { count: playableCount });

      let grpRegions: HTMLButtonElement | undefined;
      if (currentMap.regions.length > 0) {
        grpRegions = button(grpStack, '', () => setGrouping('regions'), 'lib-radio-card');
        grpRegions.id = 'lib-grp-regions';
        grpRegions.setAttribute('aria-pressed', String(activeGrouping === 'regions'));
        h('span', 'lib-radio-title', grpRegions).textContent = STRINGS.libGroupRegionsTitle;
        h('span', 'lib-radio-sub hud-num', grpRegions).textContent = fillTemplate(STRINGS.libGroupRegionsSub, { count: currentMap.regions.length });
      }

      const setGrouping = (next: 'zones' | 'regions'): void => {
        if (next === 'regions' && currentMap.regions.length === 0) return;
        grouping = next;
        activeGrouping = next;
        setImportWorkDirty(true);
        grpZones.setAttribute('aria-pressed', String(next === 'zones'));
        if (grpRegions !== undefined) grpRegions.setAttribute('aria-pressed', String(next === 'regions'));
        drawn = drawLibraryMapPreview(canvas, currentMap, next, 20);
        updateStats(currentMap, next);
        refreshFlags();
      };
    }

    updateExcluded(currentMap);

    const flagsSource: LibraryFlagSource =
      selectedSource === 'invented'
        ? 'invented'
        : selectedSource === 'historical'
          ? 'historical'
          : selectedSource === 'region'
            ? 'region'
            : 'country';
    const flagsBox = h('div', 'lib-flags-box', side);
    refreshFlags = (): void => {
      if (disposed || step !== 2 || flagsView !== flagsViewId) return;
      flagsBox.replaceChildren();
      const year = flagsSource === 'historical' ? selectedHistoricalYear : undefined;
      if (!libraryFlagsAllowed({ source: flagsSource, ...(year === undefined ? {} : { year }) })) return;
      const flagOptions = { source: flagsSource, grouping: activeGrouping, ...(year === undefined ? {} : { year }) };
      const countries = regionalCountriesOf(currentMap, flagOptions);
      if (flagsCatalogueFailed) {
        const note = h('div', 'lib-flags-note', flagsBox);
        note.setAttribute('role', 'alert');
        h('span', '', note).textContent = STRINGS.libFlagsLoadFail;
        button(
          note,
          STRINGS.createRetry,
          () => {
            flagsCatalogueFailed = false;
            refreshFlags();
          },
          'hud-btn sm',
        );
        return;
      }
      const pendingCountries = countries.filter((country) => !flagsRegionalLoaded.has(country) && !flagsRegionalFailed.has(country));
      if (flagsCatalogue === undefined || pendingCountries.length > 0) {
        void ensureCatalogue(countries).then(() => {
          if (disposed || step !== 2 || flagsView !== flagsViewId) return;
          refreshFlags();
        });
        return;
      }
      const matches = libraryFlagMatches(currentMap, flagOptions, combinedCatalogue());
      const failedCountries = countries.filter((country) => flagsRegionalFailed.has(country));
      if (matches.length > 0) {
        const total = libraryFactions(currentMap, activeGrouping).length;
        const row = h('label', 'lib-flags-check', flagsBox);
        const checkbox = h('input', '', row) as HTMLInputElement;
        checkbox.type = 'checkbox';
        checkbox.checked = flagsChoice;
        checkbox.addEventListener('change', () => {
          flagsChoice = checkbox.checked;
          setImportWorkDirty(true);
        });
        h('span', '', row).textContent = fillTemplate(STRINGS.libFlagsOption, { count: matches.length, total });
      }
      if (failedCountries.length > 0) {
        const note = h('div', 'lib-flags-note', flagsBox);
        note.setAttribute('role', 'alert');
        h('span', '', note).textContent = STRINGS.libFlagsLoadFail;
        button(
          note,
          STRINGS.createRetry,
          () => {
            for (const country of failedCountries) flagsRegionalFailed.delete(country);
            refreshFlags();
          },
          'hud-btn sm',
        );
      }
    };
    refreshFlags();

    const credit = sourceId();
    if (credit !== undefined) {
      const line = h('p', 'lib-credit-line', side);
      for (const part of libraryCreditParts(credit)) {
        if (part.href === undefined) {
          line.append(part.text);
          continue;
        }
        const link = h('a', '', line) as HTMLAnchorElement;
        link.setAttribute('href', part.href);
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
        link.textContent = part.text;
      }
    }

    const sideActions = h('div', 'lib-side-actions', side);
    button(sideActions, STRINGS.libCreateBtn, () => startCreate(nameErr), 'hud-btn primary');
    button(sideActions, STRINGS.libBackChooseBtn, backToChoose);
  };

  const renderStep3 = (): void => {
    parent.replaceChildren();
    deps.setBackAction?.(undefined);
    setOwnFileButton(false);
    renderStepper(3);

    const card = h('section', 'lib-result-card', parent);
    const thumb = h('canvas', 'lib-result-thumb', card) as HTMLCanvasElement;
    thumb.width = 800;
    thumb.height = 500;
    thumb.setAttribute('aria-label', STRINGS.libSavedThumbLabel);
    if (selectedMap !== undefined) {
      drawLibraryMapPreview(thumb, selectedMap, grouping, 18, selectedSource === 'historical');
    }

    h('h2', 'lib-result-title', card).textContent = STRINGS.libSavedHeading;
    if (savedMap !== undefined && savedStats !== undefined) {
      h('p', 'lib-result-meta hud-num', card).textContent = fillTemplate(STRINGS.libSavedMeta, {
        name: savedMap.name,
        count: savedStats.territories,
        total: savedStats.factions,
      });
    }

    const actions = h('div', 'lib-result-actions', card);
    if (savedMap !== undefined) {
      const createLink = h('a', 'hud-btn primary', actions) as HTMLAnchorElement;
      createLink.setAttribute('href', `?create=1&map=${savedMap.id}`);
      createLink.textContent = STRINGS.libCreateMatchBtn;
      createLink.addEventListener('click', () => dropCurrentScreenFromTrail());
    }
    button(actions, STRINGS.libImportAnotherBtn, () => {
      setImportWorkDirty(false);
      selectedMap = undefined;
      selectedRegion = undefined;
      selectedRegionParts = [];
      savedMap = undefined;
      savedStats = undefined;
      searchQuery = '';
      regionSearchQuery = '';
      step = 1;
      render();
    });
  };

  const render = (): void => {
    if (disposed) return;
    if (showingGuide) {
      renderGuide();
      return;
    }
    if (step === 1) renderStep1();
    else if (step === 2) renderStep2();
    else renderStep3();
  };

  loadIndex();
  loadHistoricalIndex();
  return (): void => {
    disposed = true;
    setImportWorkDirty(false);
    clearSlowTimer();
    countryReqId++;
    regionReqId++;
    loadingCountry = false;
    loadingRegion = false;
    dropHistoricalPick();
    inspectReqId++;
    if (guideOpening) {
      guideOpening = false;
      deps.session.cancel();
    }
  };
}
