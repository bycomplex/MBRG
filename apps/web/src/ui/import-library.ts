// Map library screen (spec 052 delivery 1): pick a country from the Natural Earth library or an invented map,
// review and name it, convert in the existing worker and upload straight to "Mis mapas".
// Also hosts the 3-step guide that hands off a user's own GeoJSON file to the existing importer wizard.
import type { SourceSummary } from '@mbrg/build-map/importer';
import type { OwnMap } from '@mbrg/protocol';
import { isValidName } from '@mbrg/shared';
import { signInHref } from '../core/account';
import { distinctFactionColors } from '../core/colors';
import { suggestImportState } from '../core/import-form-model';
import type { ImportState } from '../core/import-curation';
import { STAGE_PROGRESS, jobFailureItems, stageInfoOf, uploadFailureItems, type ImportErrorItem } from '../core/import-errors';
import { refuseFile, type ConvertedPackage, type JobStage } from '../core/import-messages';
import type { ImportSession } from '../core/import-session';
import { INVENTED_COUNTS, inventedMap, type InventedCount } from '../core/invented-map';
import {
  LIBRARY_INDEX_URL,
  excludedZoneNames,
  libraryCountryUrl,
  libraryRequest,
  readLibraryCountry,
  readLibraryIndex,
  searchLibraryCountries,
  type LibraryIndexEntry,
  type LibraryMap,
  type LibraryPoint,
  type LibraryZone,
} from '../core/map-library';
import { STRINGS, fillTemplate } from '../core/strings';
import { dropCurrentScreenFromTrail } from './back-nav';
import { loadLibraryBytes, type PlayNet } from './live-net';
import { button, h } from './play-dom';
import { randomUint32 } from './web-crypto';

export const FEATURED_COUNTRY_IDS: readonly string[] = ['ES', 'IT', 'MX'];

const GUIDE_GEOBOUNDARIES_URL = 'https://www.geoboundaries.org';
const GUIDE_AZGAAR_URL = 'https://azgaar.github.io/Fantasy-Map-Generator/';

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
  readonly onOpenAdvanced: (handoff?: LibraryAdvancedHandoff) => void;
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
    const byRegion = new Map(map.regions.map((r, i) => [r, palette[i]!]));
    for (const z of playable) {
      mapOut.set(z.key, byRegion.get(z.region ?? '') ?? '#8f7d5e');
    }
  } else {
    const palette = distinctFactionColors(playable.length);
    playable.forEach((z, i) => {
      mapOut.set(z.key, palette[i]!);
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
        name: item.zone.name,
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
          name: item.zone.name,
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
): DrawnPreview {
  const placed = placeLibraryMap(map);
  if (placed === null) return { polygons: [], insetRects: [] };

  const colors = zoneColorMap(map, grouping);
  const placedPolys = placed.polygons;
  const rawInsetRects = placed.insetRects;

  const contentRings: [number, number][][] = placedPolys.map((p) => p.outer);
  for (const rect of rawInsetRects) {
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
  return { polygons, insetRects };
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
): DrawnPreview {
  const ctx = canvas.getContext('2d');
  const w = canvas.width || 800;
  const h = canvas.height || 520;
  const layout = layoutLibraryPreview(map, w, h, grouping, padding);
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
  return layout;
}

function zoneNameAt(preview: DrawnPreview, x: number, y: number): string {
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
  const loadBytes = deps.loadBytes ?? ((url: string) => loadLibraryBytes(url));
  const nextSeed = deps.randomUint32 ?? (() => randomUint32());

  let disposed = false;
  let countryReqId = 0;
  let inspectReqId = 0;
  let step: 1 | 2 | 3 = 1;
  let activeTab: 'countries' | 'invented' = 'countries';
  let showingGuide = false;
  let countries: LibraryIndexEntry[] | undefined;
  let indexError = false;
  let loadingIndex = false;
  let loadingCountry = false;
  let countryErrorId: string | undefined;
  let searchQuery = '';

  const countryCache = new Map<string, LibraryMap>();

  let invCount: InventedCount = 36;
  let invSeed = nextSeed();
  let invMap: LibraryMap = inventedMap(invSeed, invCount);

  let selectedMap: LibraryMap | undefined;
  let selectedSource: 'country' | 'invented' = 'country';
  let mapName = '';
  let grouping: 'zones' | 'regions' = 'zones';
  let creating = false;
  let savedMap: OwnMap | undefined;
  let savedStats: { territories: number; factions: number } | undefined;

  let guideFile: File | undefined;
  let guideError = '';
  let guideOpening = false;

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
        loadingCountry = false;
        showingGuide = true;
        guideError = '';
        render();
      },
      'hud-btn lib-topbar-file-btn',
    );
    btn.setAttribute('aria-pressed', String(showingGuide));
  };

  const renderStepper = (active: 1 | 2 | 3): HTMLElement => {
    const nav = h('nav', 'import-steps', parent);
    nav.setAttribute('aria-label', STRINGS.importStepsLabel);
    const items: [1 | 2 | 3, string, string][] = [
      [1, STRINGS.importStepNum1, STRINGS.libStep1],
      [2, STRINGS.importStepNum2, STRINGS.libStep2],
      [3, STRINGS.importStepNum3, STRINGS.libStep3],
    ];
    for (const [num, roman, label] of items) {
      const cls = num < active ? 'import-step is-done' : num === active ? 'import-step is-active' : 'import-step';
      const item = h('div', cls, nav);
      if (num === active) item.setAttribute('aria-current', 'step');
      h('span', 'import-step-num', item).textContent = roman;
      h('span', '', item).textContent = label;
    }
    return nav;
  };

  const canPaintStep1Countries = (): boolean =>
    !disposed && !creating && step === 1 && !showingGuide && activeTab === 'countries';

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
    render();
    void loadBytes(LIBRARY_INDEX_URL).then((bytes) => {
      loadingIndex = false;
      if (bytes !== null) {
        const parsed = readLibraryIndex(bytes);
        if (parsed.ok) {
          countries = parsed.value.countries;
          indexError = false;
          if (canPaintStep1Countries()) render();
          return;
        }
      }
      indexError = true;
      if (canPaintStep1Countries()) render();
    });
  };

  const openCountry = (id: string): void => {
    if (disposed || creating) return;
    const cached = countryCache.get(id);
    if (cached !== undefined) {
      countryReqId++;
      loadingCountry = false;
      selectedMap = cached;
      selectedSource = 'country';
      mapName = cached.name;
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
          mapName = parsed.value.name;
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

  const renderProgress = (name: string): { update: (stage: JobStage) => void; setUploading: () => void; cancelBtn: HTMLButtonElement } => {
    parent.replaceChildren();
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
    const fill = h('div', 'conv-prog-fill', track);

    const ul = h('ul', 'conv-stage-list', card);
    const rows = new Map<JobStage, { li: HTMLElement; dot: HTMLElement }>();
    for (const info of STAGE_PROGRESS) {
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
      const activeIdx = STAGE_PROGRESS.findIndex((s) => s.stage === stage);
      stageText.textContent = libStageLabel(stage);
      pctText.textContent = `${info.pct} %`;
      track.setAttribute('aria-valuenow', String(info.pct));
      fill.style.width = `${info.pct}%`;
      STAGE_PROGRESS.forEach((s, idx) => {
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
      stageText.textContent = STRINGS.libUploadingLabel;
      pctText.textContent = '100 %';
      track.setAttribute('aria-valuenow', '100');
      fill.style.width = '100%';
      for (const s of STAGE_PROGRESS) {
        const r = rows.get(s.stage)!;
        r.li.className = 'is-done';
        r.dot.textContent = STRINGS.convDotDone;
      }
      cancelBtn.disabled = true;
    };

    update('reading');
    return { update, setUploading, cancelBtn };
  };

  const renderErrors = (
    headingText: string,
    items: readonly ImportErrorItem[],
    options?: { retry?: () => void; uncertain?: boolean; signIn?: boolean },
  ): void => {
    if (disposed) return;
    parent.replaceChildren();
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
      () => {
        step = 2;
        render();
      },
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

  const uploadPackage = (pkg: ConvertedPackage, trimmed: string, nameErrorEl: HTMLElement): void => {
    if (disposed || creating) return;
    creating = true;
    const progress = renderProgress(trimmed);
    progress.setUploading();
    const files = [
      { name: 'map.json', bytes: pkg.files['map.json'] },
      { name: 'ids.png', bytes: pkg.files['ids.png'] },
      { name: 'presentation.json', bytes: pkg.files['presentation.json'] },
    ];
    void deps.net.uploadOwnMap(trimmed, files).then((uploaded) => {
      creating = false;
      if (disposed) return;
      if (!uploaded.ok) {
        const auth = isAuthUploadOutcome(uploaded.outcome);
        renderErrors(STRINGS.convUploadErrTitle, uploadFailureItems(uploaded.outcome, uploaded.items, uploaded.retryAfter), {
          uncertain: isUncertainUploadOutcome(uploaded.outcome),
          signIn: auth,
          retry: auth ? undefined : () => uploadPackage(pkg, trimmed, nameErrorEl),
        });
        return;
      }
      savedMap = uploaded.value;
      savedStats = { territories: pkg.territories, factions: pkg.factions };
      step = 3;
      render();
    });
  };

  const startCreate = (nameErrorEl: HTMLElement): void => {
    if (disposed || creating || selectedMap === undefined) return;
    const trimmed = mapName.trim();
    if (!isValidName(trimmed) || trimmed.length > 60) {
      nameErrorEl.textContent = STRINGS.importErrBadName;
      nameErrorEl.hidden = false;
      return;
    }
    nameErrorEl.hidden = true;
    creating = true;
    countryReqId++;
    loadingCountry = false;

    const chosenMap = selectedMap;
    const chosenGrouping: 'zones' | 'regions' =
      grouping === 'regions' && chosenMap.regions.length > 0 ? 'regions' : 'zones';

    let cancelled = false;
    const progress = renderProgress(trimmed);
    progress.cancelBtn.addEventListener('click', () => {
      if (cancelled) return;
      cancelled = true;
      creating = false;
      deps.session.cancel();
      step = 2;
      render();
    });

    const request = libraryRequest(chosenMap, { name: trimmed, grouping: chosenGrouping });
    void deps.session
      .run(request, (stage) => {
        if (!cancelled && !disposed) progress.update(stage);
      })
      .then((res) => {
        if (cancelled || disposed) return;
        if (!res.ok) {
          creating = false;
          if (res.problem === 'cancelled') {
            step = 2;
            render();
            return;
          }
          renderErrors(STRINGS.convErrTitle, jobFailureItems(res), {
            retry: () => {
              if (!creating) startCreate(nameErrorEl);
            },
          });
          return;
        }
        const pkg = res.package;
        creating = false;
        uploadPackage(pkg, trimmed, nameErrorEl);
      });
  };

  const renderGuide = (): void => {
    parent.replaceChildren();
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
      renderGuide();
    });
    button(drop, STRINGS.libGuidePickBtn, () => input.click(), 'hud-btn primary');

    const footer = h('div', 'lib-panel-footer', panel);
    button(footer, STRINGS.libGuideBackBtn, () => {
      inspectReqId++;
      if (guideOpening) {
        guideOpening = false;
        deps.session.cancel();
      }
      showingGuide = false;
      guideError = '';
      render();
    });
    const openBtn = button(
      footer,
      guideOpening ? STRINGS.libGuideOpening : STRINGS.libGuideOpenBtn,
      () => {
        if (disposed || guideOpening) return;
        if (guideFile === undefined) {
          disposed = true;
          deps.onOpenAdvanced();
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
          disposed = true;
          deps.onOpenAdvanced({ file: picked, summary: res.summary, state: suggested });
        });
      },
      'hud-btn primary',
    );
    openBtn.disabled = guideOpening;
  };

  const renderStep1 = (focusTarget?: string): void => {
    if (disposed) return;
    parent.replaceChildren();
    setOwnFileButton(true);
    renderStepper(1);

    const panel = h('main', 'import-panel', parent);
    const tabs = h('div', 'lib-tabs', panel);
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', STRINGS.libTabsLabel);

    const switchTab = (next: 'countries' | 'invented', refocus = false): void => {
      if (activeTab === next) return;
      countryReqId++;
      loadingCountry = false;
      activeTab = next;
      renderStep1(refocus ? `tab-${next}` : undefined);
    };

    const tabCountries = button(tabs, STRINGS.libTabCountries, () => switchTab('countries'), 'lib-tab');
    tabCountries.id = 'lib-tab-countries';
    tabCountries.setAttribute('role', 'tab');
    tabCountries.setAttribute('aria-selected', String(activeTab === 'countries'));
    tabCountries.setAttribute('aria-controls', 'lib-pane-countries');
    tabCountries.tabIndex = activeTab === 'countries' ? 0 : -1;

    const tabInvented = button(tabs, STRINGS.libTabInvented, () => switchTab('invented'), 'lib-tab');
    tabInvented.id = 'lib-tab-invented';
    tabInvented.setAttribute('role', 'tab');
    tabInvented.setAttribute('aria-selected', String(activeTab === 'invented'));
    tabInvented.setAttribute('aria-controls', 'lib-pane-invented');
    tabInvented.tabIndex = activeTab === 'invented' ? 0 : -1;

    const onTabKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft' || ev.key === 'Home' || ev.key === 'End') {
        ev.preventDefault();
        const next: 'countries' | 'invented' =
          ev.key === 'Home' ? 'countries' : ev.key === 'End' ? 'invented' : activeTab === 'countries' ? 'invented' : 'countries';
        switchTab(next, true);
      }
    };
    tabCountries.addEventListener('keydown', onTabKey);
    tabInvented.addEventListener('keydown', onTabKey);

    if (focusTarget === 'tab-countries') tabCountries.focus?.();
    if (focusTarget === 'tab-invented') tabInvented.focus?.();

    if (activeTab === 'countries') {
      const pane = h('section', 'lib-body', panel);
      pane.id = 'lib-pane-countries';
      pane.setAttribute('role', 'tabpanel');
      pane.setAttribute('aria-labelledby', 'lib-tab-countries');

      if (loadingIndex) {
        const box = h('div', 'lib-loading-box', pane);
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        h('div', '', box).textContent = STRINGS.libLoading;
        const bar = h('div', 'lib-bar', box);
        h('i', '', bar);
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
        const box = h('div', 'lib-loading-box', pane);
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        h('div', '', box).textContent = STRINGS.libLoadingCountry;
        const bar = h('div', 'lib-bar', box);
        h('i', '', bar);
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
            h('span', 'lib-card-name', body).textContent = entry.name;
            h('span', 'lib-card-meta hud-num', body).textContent = formatEntryMeta(entry);
          }

          const rest = filterNonFeatured(listEntries);
          listWrap.hidden = rest.length === 0;
          emptyBox.hidden = true;
          for (const entry of rest) {
            const li = h('li', '', listWrap);
            const row = button(li, '', () => openCountry(entry.id), 'lib-catalog-row');
            row.dataset.countryId = entry.id;
            h('span', 'lib-catalog-name', row).textContent = entry.name;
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
            h('span', 'lib-catalog-name', row).textContent = entry.name;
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

    // Tab 2: Invented maps (no seed label or field!)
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
        loadingCountry = false;
        selectedMap = invMap;
        selectedSource = 'invented';
        mapName = fillTemplate(STRINGS.libInvDefaultName, { count: invMap.zones.length });
        grouping = 'zones';
        step = 2;
        render();
      },
      'hud-btn primary',
    );
  };

  const renderStep2 = (): void => {
    if (selectedMap === undefined) {
      step = 1;
      renderStep1();
      return;
    }
    const currentMap = selectedMap;
    const activeGrouping: 'zones' | 'regions' =
      grouping === 'regions' && currentMap.regions.length > 0 ? 'regions' : 'zones';

    parent.replaceChildren();
    setOwnFileButton(false);
    renderStepper(2);

    const panel = h('main', 'import-panel', parent);
    const split = h('div', 'lib-split', panel);

    const canvasCol = h('div', 'lib-canvas-col', split);
    const stage = h('div', 'lib-canvas-stage', canvasCol);
    const canvas = h('canvas', '', stage) as HTMLCanvasElement;
    canvas.width = 800;
    canvas.height = 520;
    canvas.setAttribute('aria-label', STRINGS.libPreviewLabel);
    let drawn = drawLibraryMapPreview(canvas, currentMap, activeGrouping, 20);

    const foot = h('div', 'lib-canvas-foot', canvasCol);
    const hoverEl = h('span', '', foot);
    const excludedSet = new Set(currentMap.exclude);
    const playableCount = currentMap.zones.filter((z) => !excludedSet.has(z.key)).length;
    const statsEl = h('span', 'hud-num', foot);
    const updateStats = (g: 'zones' | 'regions'): void => {
      const fCount = g === 'regions' && currentMap.regions.length > 0 ? currentMap.regions.length : playableCount;
      statsEl.textContent = fillTemplate(STRINGS.libPreviewStats, { count: playableCount, total: fCount });
    };
    updateStats(activeGrouping);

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
      selectedSource === 'country' ? currentMap.name : STRINGS.libReviewHeading;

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
    });

    const nameErr = h('div', 'import-alert', side);
    nameErr.setAttribute('role', 'alert');
    nameErr.hidden = true;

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
      grpZones.setAttribute('aria-pressed', String(next === 'zones'));
      if (grpRegions !== undefined) grpRegions.setAttribute('aria-pressed', String(next === 'regions'));
      drawn = drawLibraryMapPreview(canvas, currentMap, next, 20);
      updateStats(next);
    };

    const excluded = excludedZoneNames(currentMap);
    if (excluded.length > 0) {
      h('p', 'lib-excluded-line', side).textContent = fillTemplate(STRINGS.libExcludedLine, {
        names: excluded.join(', '),
      });
    }

    if (selectedSource === 'country') {
      h('p', 'lib-credit-line', side).textContent = STRINGS.libCreditLine;
    }

    const sideActions = h('div', 'lib-side-actions', side);
    button(sideActions, STRINGS.libCreateBtn, () => startCreate(nameErr), 'hud-btn primary');
    button(sideActions, STRINGS.libBackChooseBtn, () => {
      step = 1;
      render();
    });
  };

  const renderStep3 = (): void => {
    parent.replaceChildren();
    setOwnFileButton(false);
    renderStepper(3);

    const card = h('section', 'lib-result-card', parent);
    const thumb = h('canvas', 'lib-result-thumb', card) as HTMLCanvasElement;
    thumb.width = 800;
    thumb.height = 500;
    thumb.setAttribute('aria-label', STRINGS.libSavedThumbLabel);
    if (selectedMap !== undefined) {
      drawLibraryMapPreview(thumb, selectedMap, grouping, 18);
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
      selectedMap = undefined;
      savedMap = undefined;
      savedStats = undefined;
      searchQuery = '';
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
  return (): void => {
    disposed = true;
    countryReqId++;
    loadingCountry = false;
    inspectReqId++;
    if (guideOpening) {
      guideOpening = false;
      deps.session.cancel();
    }
  };
}
