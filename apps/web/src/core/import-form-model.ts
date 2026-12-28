// Spec 052 FR-957, FR-958: pure helpers for the browser import form (auto column suggestions, coordinate/size formatting,
// filter/exclude text parsing, and form readiness checks). Kept free of DOM so it is testable in Node.
import { readUserMapName, USER_MAP_NAME_MAX } from '@mbrg/protocol';
import type { Extent, Filter, PropertySummary, SourceSummary } from '@mbrg/build-map/importer';
import { emptyImportState, SIDE_MIN, type ImportState } from './import-curation';
import { SIDE_MAX } from './import-messages';
import { STRINGS, currentLanguage, fillTemplate } from './strings';

export type ProjectionId = ImportState['params']['projection'];

export interface ProjectionOption {
  readonly id: ProjectionId;
  readonly label: string;
  readonly hint: string;
}

export const projectionOptions = (): readonly ProjectionOption[] => [
  { id: 'laea', label: STRINGS.importProjLaea, hint: STRINGS.importProjLaeaHint },
  { id: 'equal-earth', label: STRINGS.importProjEqualEarth, hint: STRINGS.importProjEqualEarthHint },
  { id: 'robinson', label: STRINGS.importProjRobinson, hint: STRINGS.importProjRobinsonHint },
];

export interface DetailOption {
  readonly side: number;
  readonly label: string;
  readonly px: string;
}

export const detailOptions = (): readonly DetailOption[] => [
  { side: 1024, label: STRINGS.importDetailLight, px: fillTemplate(STRINGS.importDetailPx, { size: 1024 }) },
  { side: 2048, label: STRINGS.importDetailNormal, px: fillTemplate(STRINGS.importDetailPx, { size: 2048 }) },
  { side: 4096, label: STRINGS.importDetailHigh, px: fillTemplate(STRINGS.importDetailPx, { size: 4096 }) },
];

const KEY_HINT = /(?:^|[_-])(id|cod|code|codigo|iso|key|clave|ine|fips|gid)(?:$|[_-])/i;
const NAME_HINT = /(?:^|[_-])(name|nombre|prov|provincia|mun|municipio|pais|country|admin|title|label|region)(?:$|[_-])/i;

/** Turns a source filename into a clean default map display name within USER_MAP_NAME_MAX. */
export function defaultMapName(fileName: string): string {
  const base = fileName.replace(/\.(?:geo)?json$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const clipped = base.slice(0, USER_MAP_NAME_MAX).trim();
  return clipped;
}

/** Suggests initial columns and map name from a GeoJSON inspect summary. */
export function suggestImportState(fileName: string, summary: SourceSummary, existingMapName?: string): ImportState {
  const name = existingMapName !== undefined && existingMapName.trim() !== '' ? existingMapName.trim() : defaultMapName(fileName);
  const state = emptyImportState(fileName, name);
  const props = summary.properties;
  if (props.length === 0) return state;

  const uniqueProps = props.filter((p) => p.unique);
  const keyProp = uniqueProps.find((p) => KEY_HINT.test(p.name)) ?? uniqueProps[0] ?? props[0]!;
  const stringProps = props.filter((p) => p.types.includes('string'));
  const nameProp = stringProps.find((p) => NAME_HINT.test(p.name)) ?? stringProps[0] ?? keyProp;

  state.columns.key = keyProp.name;
  state.columns.name = [nameProp.name];
  state.factionBy = { property: keyProp.name, nameProperty: nameProp.name };
  return state;
}

/** Counts how many initial factions the current grouping setting will produce for a source summary. */
export function initialFactionCount(state: ImportState, summary: SourceSummary): number {
  const groupProp = state.factionBy?.property;
  if (groupProp !== undefined && groupProp !== '') {
    const found = summary.properties.find((p) => p.name === groupProp);
    if (found !== undefined && found.distinctValues > 0) return found.distinctValues;
  }
  return summary.features;
}

/** Properties suitable as a faction grouping column (between 2 and features-1 distinct values). */
export function groupableProperties(summary: SourceSummary): PropertySummary[] {
  return summary.properties.filter((p) => p.distinctValues >= 2 && p.distinctValues < summary.features);
}

/** Formats a byte count with the active decimal separator: MB for >= 1 MiB, KB otherwise. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = (bytes / (1024 * 1024)).toFixed(1).replace('.', currentLanguage() === 'es' ? ',' : '.');
    return fillTemplate(STRINGS.importSizeMb, { value: mb });
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return fillTemplate(STRINGS.importSizeKb, { value: kb });
}

function deg(value: number, positive: string, negative: string): string {
  const abs = Math.abs(value).toFixed(1).replace('.', currentLanguage() === 'es' ? ',' : '.');
  return fillTemplate(value < 0 ? negative : positive, { value: abs });
}

/** Formats longitude range of an extent, or a dash when absent. */
export function formatLonRange(extent: Extent | null): string {
  if (extent === null) return STRINGS.hudUnknown;
  const west = deg(extent.west, STRINGS.importDegEast, STRINGS.importDegWest);
  const east = deg(extent.east, STRINGS.importDegEast, STRINGS.importDegWest);
  return fillTemplate(STRINGS.importDegRange, { text: west, value: east });
}

/** Formats latitude range of an extent, or a dash when absent. */
export function formatLatRange(extent: Extent | null): string {
  if (extent === null) return STRINGS.hudUnknown;
  const south = deg(extent.south, STRINGS.importDegNorth, STRINGS.importDegSouth);
  const north = deg(extent.north, STRINGS.importDegNorth, STRINGS.importDegSouth);
  return fillTemplate(STRINGS.importDegRange, { text: south, value: north });
}

/** Formats up to 3 sample values of a property for dropdowns and summary tables. */
export function formatSamples(prop: PropertySummary, limit = 3): string {
  const shown = prop.firstValues.slice(0, limit).map((v) => String(v));
  return shown.join(', ') + (prop.distinctValues > limit ? '...' : '');
}

function scalarOf(raw: string): string | number {
  if (/^-?[0-9]+$/.test(raw)) {
    const n = Number(raw);
    if (Number.isSafeInteger(n)) return n;
  }
  return raw;
}

/**
 * Parses the advanced filter text into importer `Filter[]`.
 * Clauses are separated by `;` or newline:
 * - `prop = val1, val2` -> `eq` (1 value) or `in` (multiple values)
 * - `prop >= 10` -> `gte`
 * - `prop <= 10` -> `lte`
 * - `bbox = minLon, minLat, maxLon, maxLat` -> `bbox` (`intersects`)
 */
export function parseFilterText(text: string): Filter[] {
  const out: Filter[] = [];
  for (const part of text.split(/[;\n]+/)) {
    const clause = part.trim();
    if (clause === '') continue;
    const gte = /^([^=<>]+?)\s*>=\s*(-?[0-9]+(?:\.[0-9]+)?)$/.exec(clause);
    if (gte !== null) {
      out.push({ property: gte[1]!.trim(), gte: Number(gte[2]!) });
      continue;
    }
    const lte = /^([^=<>]+?)\s*<=\s*(-?[0-9]+(?:\.[0-9]+)?)$/.exec(clause);
    if (lte !== null) {
      out.push({ property: lte[1]!.trim(), lte: Number(lte[2]!) });
      continue;
    }
    const eq = /^([^=<>]+?)\s*=\s*(.+)$/.exec(clause);
    if (eq === null) continue;
    const prop = eq[1]!.trim();
    const values = eq[2]!
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    if (prop === '' || values.length === 0) continue;
    if (prop.toLowerCase() === 'bbox' && values.length === 4) {
      const nums = values.map(Number);
      if (nums.every((n) => Number.isFinite(n))) {
        out.push({ bbox: [nums[0]!, nums[1]!, nums[2]!, nums[3]!], mode: 'intersects' });
        continue;
      }
    }
    if (values.length === 1) out.push({ property: prop, eq: scalarOf(values[0]!) });
    else out.push({ property: prop, in: values.map(scalarOf) });
  }
  return out;
}

/** Formats `Filter[]` back into the compact filter text input. */
export function formatFilterText(filters: readonly Filter[]): string {
  return filters
    .map((f) => {
      if ('bbox' in f) return `bbox = ${f.bbox.join(', ')}`;
      if ('in' in f) return `${f.property} = ${f.in.join(', ')}`;
      if ('eq' in f) return `${f.property} = ${String(f.eq)}`;
      if ('gte' in f) return `${f.property} >= ${f.gte}`;
      return `${f.property} <= ${f.lte}`;
    })
    .join('; ');
}

/** Parses comma- or newline-separated unit keys to exclude. */
export function parseExcludeText(text: string): string[] {
  return text
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** Formats excluded unit keys for the text input. */
export function formatExcludeText(exclude: readonly string[]): string {
  return exclude.join(', ');
}

export type FormReadiness =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** Checks whether step 1 has the required inputs to run the prepare step. */
export function formReadiness(state: ImportState, hasFile: boolean): FormReadiness {
  if (!hasFile) return { ok: false, message: STRINGS.importErrNoFile };
  if (readUserMapName(state.mapName.trim()) === undefined) return { ok: false, message: STRINGS.importErrBadName };
  if (state.columns.key.trim() === '') return { ok: false, message: STRINGS.importErrNoKey };
  if (state.columns.name.length === 0 || state.columns.name[0]!.trim() === '') return { ok: false, message: STRINGS.importErrNoNameCol };
  if (!Number.isInteger(state.params.side) || state.params.side < SIDE_MIN || state.params.side > SIDE_MAX) {
    return { ok: false, message: STRINGS.importErrBadSide };
  }
  return { ok: true };
}
