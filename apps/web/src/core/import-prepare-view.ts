// Spec 052 FR-959, FR-960: pure helpers for the Prepare step UI (2-D projection for preview and sea pins,
// point-in-polygon hit-testing, territory filtering, faction counts, and live PrepareError notices).
import { namesIn, type NameLanguage } from '@mbrg/shared';
import type { Extent } from '@mbrg/build-map/importer';
import type { ImportState } from './import-curation';
import type { PreparedMap, PreparedTerritory, Rings } from './import-messages';
import type { PrepareError } from './import-prepare';
import { STRINGS, currentLanguage, fillTemplate } from './strings';

export interface PreviewFrame {
  readonly width: number;
  readonly height: number;
  readonly pad: number;
  readonly west: number;
  readonly north: number;
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly cosLat: number;
}

/** Computes an aspect-preserving 2-D frame for lon/lat rings inside a canvas of `width x height`. */
export function previewFrame(extent: Extent | null, width: number, height: number, pad = 16): PreviewFrame {
  const e = extent ?? { west: -10, east: 10, south: 35, north: 45 };
  const midLat = (e.south + e.north) * 0.5;
  const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
  const spanX = Math.max(1e-4, (e.east - e.west) * cosLat);
  const spanY = Math.max(1e-4, e.north - e.south);
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const scale = Math.min(innerW / spanX, innerH / spanY);
  const drawW = spanX * scale;
  const drawH = spanY * scale;
  return {
    width,
    height,
    pad,
    west: e.west,
    north: e.north,
    scale,
    offsetX: (width - drawW) * 0.5,
    offsetY: (height - drawH) * 0.5,
    cosLat,
  };
}

/** Projects a lon/lat point into canvas pixels. */
export function lonLatToCanvas(frame: PreviewFrame, lon: number, lat: number): { x: number; y: number } {
  return {
    x: frame.offsetX + (lon - frame.west) * frame.cosLat * frame.scale,
    y: frame.offsetY + (frame.north - lat) * frame.scale,
  };
}

/** Inverts a canvas pixel position back into lon/lat degrees. */
export function canvasToLonLat(frame: PreviewFrame, x: number, y: number): { lon: number; lat: number } {
  return {
    lon: frame.west + (x - frame.offsetX) / (frame.cosLat * frame.scale),
    lat: frame.north - (y - frame.offsetY) / frame.scale,
  };
}

/** Even-odd ray-cast test for one point against a list of lon/lat rings. */
export function pointInRings(lon: number, lat: number, rings: Rings): boolean {
  let inside = false;
  for (const ring of rings) {
    const n = ring.length;
    if (n < 6) continue;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const xi = ring[i]!;
      const yi = ring[i + 1]!;
      const xj = ring[j]!;
      const yj = ring[j + 1]!;
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** Returns the first land territory containing `(lon, lat)`, or undefined if in water/background. */
export function hitTestLandTerritory(prepared: PreparedMap, lon: number, lat: number): PreparedTerritory | undefined {
  for (const t of prepared.territories) {
    if (t.type !== 'land') continue;
    if (pointInRings(lon, lat, t.rings)) return t;
  }
  return undefined;
}

/** True when `(lon, lat)` falls on any land territory or background land polygon (not open water). */
export function isPointOnLand(prepared: PreparedMap, lon: number, lat: number): boolean {
  if (hitTestLandTerritory(prepared, lon, lat) !== undefined) return true;
  return pointInRings(lon, lat, prepared.other);
}

/** Current faction key of a land territory from editable `state`, falling back to `prepared`. */
export function territoryFactionKey(state: ImportState, territory: PreparedTerritory): string | undefined {
  if (territory.type !== 'land') return undefined;
  for (const unitKey of territory.units) {
    const f = state.units[unitKey]?.faction;
    if (f !== undefined) return f;
  }
  return territory.faction;
}

/** Current display name of a territory from editable `state`, falling back to `prepared` or key. */
export function territoryDisplayName(
  state: ImportState,
  territory: PreparedTerritory,
  language = currentLanguage(),
): string {
  const base = state.territoryNames[territory.key] ?? territory.name ?? territory.key;
  return namesIn({ name: base, nameEn: state.territoryNamesEn?.[territory.key] }, language).name;
}

/**
 * Resolves an inline name edit against the CURRENT entry's displayed name in `language`.
 * Returns `undefined` when the trimmed value equals what is currently displayed (leave both languages intact).
 * Otherwise returns `{ name }` (even if the user deliberately typed the original Spanish name in English mode).
 */
export function resolveEditedName(
  entry: { readonly name: string; readonly nameEn?: string },
  input: string,
  language: NameLanguage,
): { readonly name: string } | undefined {
  const trimmed = input.trim();
  if (trimmed === namesIn(entry, language).name) return undefined;
  return { name: trimmed };
}

/** Counts how many land territories each faction currently owns. */
export function factionTerritoryCounts(state: ImportState, prepared: PreparedMap): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of state.factions) counts.set(f.key, 0);
  for (const t of prepared.territories) {
    if (t.type !== 'land') continue;
    const fk = territoryFactionKey(state, t);
    if (fk !== undefined) counts.set(fk, (counts.get(fk) ?? 0) + 1);
  }
  return counts;
}

/** Filters territories by name or faction name in either language (case-insensitive substring match). */
export function filterTerritories(
  state: ImportState,
  prepared: PreparedMap,
  query: string,
): PreparedTerritory[] {
  const q = query.trim().toLowerCase();
  if (q === '') return prepared.territories;
  const factionNames = new Map(
    state.factions.map((f) => [f.key, [f.name.toLowerCase(), f.nameEn?.toLowerCase() ?? ''] as const]),
  );
  return prepared.territories.filter((t) => {
    const base = (state.territoryNames[t.key] ?? t.name ?? t.key).toLowerCase();
    const en = (state.territoryNamesEn?.[t.key] ?? '').toLowerCase();
    if (base.includes(q) || (en !== '' && en.includes(q))) return true;
    const fk = territoryFactionKey(state, t);
    if (fk !== undefined) {
      const pair = factionNames.get(fk);
      if (pair !== undefined && (pair[0].includes(q) || (pair[1] !== '' && pair[1].includes(q)))) return true;
    }
    return false;
  });
}

/** Live warning line for one PrepareError (used directly inside Prepare). */
export function prepareWarningText(error: PrepareError, state: ImportState): string {
  const lang = currentLanguage();
  const nameOf = (key: string): string => {
    const faction = state.factions.find((f) => f.key === key);
    return faction === undefined ? key : namesIn(faction, lang).name;
  };
  switch (error.kind) {
    case 'duplicate-color':
      return fillTemplate(STRINGS.prepWarnDuplicateColor, {
        value: error.color,
        names: error.factions.map(nameOf).join(', '),
      });
    case 'duplicate-faction-name':
      return fillTemplate(STRINGS.prepWarnDuplicateName, { name: error.name });
    case 'faction-without-territory':
      return fillTemplate(STRINGS.prepWarnEmptyFaction, { name: nameOf(error.faction) });
    case 'too-few-factions':
      return fillTemplate(STRINGS.prepWarnTooFewFactions, { count: error.count });
    case 'missing-faction':
      return fillTemplate(STRINGS.prepWarnMissingFaction, { text: error.unit });
    case 'sea-with-faction':
      return fillTemplate(STRINGS.prepWarnSeaWithFaction, { text: error.unit });
    case 'unknown-unit':
      return fillTemplate(STRINGS.prepWarnUnknownUnit, { text: error.unit });
    default:
      return fillTemplate(STRINGS.prepWarnGeneric, { kind: error.kind });
  }
}

/** Safe ASCII download filename for exporting a local curation draft. */
export function curationDownloadName(mapName: string): string {
  const slug = mapName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'mapa'}-borrador.json`;
}
