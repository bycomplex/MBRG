// Spec 052 FR-958, FR-959: the browser importer's state, its conversion to the curation file the worker reads, and the
// export/load of that file. Pure; the state is plain JSON (records and arrays), the curation is the importer's type.
import type { CropRect, Curation, CurationError, FactionEntry, Filter, GroupBy, Params, SeaEntry, UnitEntry } from '@mbrg/build-map/importer';
import { parseCuration } from '@mbrg/build-map/importer';
import { SIDE_MAX, type JobFailure } from './import-messages';

/** FR-958, FR-600: the smallest image side the curation schema accepts (the browser's largest is `SIDE_MAX`). */
export const SIDE_MIN = 64;
/** FR-958, FR-600: development parameters of `DRAFT_PARAMS` (003b dev map). */
export const IMPORT_DEFAULTS = { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea' } as const;

/** FR-670, FR-958: the tiling settings a saved curation may carry; the browser form only toggles tiling (off or defaults). */
export interface ImportTiling {
  targetTiles?: number;
  tileKm?: number;
  openTileKm?: number;
  farTileKm?: number;
  coastBandKm?: number;
  reachKm?: number;
  maxTiles?: number;
  zones?: Record<string, number>;
}

/** FR-600: the parameters a browser import may set; `tiling` absent is on with every default, `false` turns it off. */
export interface ImportParams {
  side: number;
  margin: number;
  minPieceSize: number;
  projection: Params['projection'];
  gapFill?: number;
  contextGap?: number;
  exclaveReach?: number;
  enclosedReach?: number;
  tiling?: false | ImportTiling;
  /** Optional crop of the W x W frame (library maps); the editable form leaves it untouched. */
  crop?: CropRect;
  /** Historical maps: absorb small coastal context-land slivers touching or near a faction into that faction. */
  absorbContextSlivers?: boolean;
}

/**
 * FR-958, FR-959: the editable state of one browser import: the form fields of FR-958 and the prepare step's edits to the
 * curation's own `units`, `factions`, `territoryNames` and `seas`. `mapName` is the upload's display name, which the
 * curation schema does not carry; `primary` is the primary source's file label.
 */
export interface ImportState {
  mapName: string;
  primary: string;
  columns: { key: string; name: string[] };
  select: Filter[];
  exclude: string[];
  params: ImportParams;
  units: Record<string, UnitEntry>;
  territoryBy?: GroupBy;
  territoryNames: Record<string, string>;
  /** English territory names by territory key; a territory named by hand has none. */
  territoryNamesEn?: Record<string, string>;
  factions: FactionEntry[];
  factionBy?: GroupBy;
  seas: SeaEntry[];
}

/** The curation file of the browser subset: every member of the schema, with no context, insets, flags or tiling names. */
export interface CurationFile {
  primary: string;
  context: [];
  columns: { key: string; name: string[] };
  select: Filter[];
  exclude: string[];
  params: ImportParams;
  units: Record<string, UnitEntry>;
  territoryBy?: GroupBy;
  territoryNames: Record<string, string>;
  /** English territory names by territory key; a territory named by hand has none. */
  territoryNamesEn?: Record<string, string>;
  factions: FactionEntry[];
  factionBy?: GroupBy;
  seas: SeaEntry[];
  insets: [];
}

/** A fresh draft from the inspect step: the defaults of the form, with the key and name columns still empty. */
export function emptyImportState(primary: string, mapName = ''): ImportState {
  return {
    mapName,
    primary,
    columns: { key: '', name: [] },
    select: [],
    exclude: [],
    params: { ...IMPORT_DEFAULTS },
    units: {},
    territoryNames: {},
    factions: [],
    seas: [],
  };
}

function recordOf<T>(record: Record<string, T>, copy: (value: T) => T): Record<string, T> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, copy(value)]));
}

function cleanUnit(entry: UnitEntry): UnitEntry {
  const out: UnitEntry = {};
  if (entry.name !== undefined) out.name = entry.name;
  if (entry.kind !== undefined) out.kind = entry.kind;
  if (entry.territory !== undefined) out.territory = entry.territory;
  if (entry.faction !== undefined) out.faction = entry.faction;
  return out;
}

/** A sea seed with only its defined members, in schema order. */
export function cleanSea(sea: SeaEntry): SeaEntry {
  return { name: sea.name, ...(sea.nameEn === undefined ? {} : { nameEn: sea.nameEn }), lon: sea.lon, lat: sea.lat };
}

/** A faction entry with only its defined members, in schema order. */
export function cleanFaction(entry: FactionEntry): FactionEntry {
  return {
    key: entry.key,
    name: entry.name,
    ...(entry.shortName === undefined ? {} : { shortName: entry.shortName }),
    ...(entry.nameEn === undefined ? {} : { nameEn: entry.nameEn }),
    ...(entry.shortNameEn === undefined ? {} : { shortNameEn: entry.shortNameEn }),
    ...(entry.color === undefined ? {} : { color: entry.color }),
  };
}

function cleanFilter(filter: Filter): Filter {
  if ('bbox' in filter) return { bbox: [filter.bbox[0], filter.bbox[1], filter.bbox[2], filter.bbox[3]], mode: filter.mode };
  if ('in' in filter) return { property: filter.property, in: [...filter.in] };
  if ('eq' in filter) return { property: filter.property, eq: filter.eq };
  if ('gte' in filter) return { property: filter.property, gte: filter.gte };
  return { property: filter.property, lte: filter.lte };
}

/** One group rule with only its defined members; an empty property is no rule; `noOwner` only belongs to `factionBy`. */
function cleanGroup(rule: GroupBy | undefined, withNoOwner: boolean): GroupBy | undefined {
  if (rule === undefined || rule.property === '') return undefined;
  const out: GroupBy = { property: rule.property };
  if (rule.nameProperty !== undefined && rule.nameProperty !== '') out.nameProperty = rule.nameProperty;
  if (withNoOwner && rule.noOwner !== undefined) out.noOwner = [...rule.noOwner];
  return out;
}

function cleanTiling(tiling: ImportTiling): ImportTiling {
  const out: ImportTiling = {};
  if (tiling.targetTiles !== undefined) out.targetTiles = tiling.targetTiles;
  if (tiling.tileKm !== undefined) out.tileKm = tiling.tileKm;
  if (tiling.openTileKm !== undefined) out.openTileKm = tiling.openTileKm;
  if (tiling.farTileKm !== undefined) out.farTileKm = tiling.farTileKm;
  if (tiling.coastBandKm !== undefined) out.coastBandKm = tiling.coastBandKm;
  if (tiling.reachKm !== undefined) out.reachKm = tiling.reachKm;
  if (tiling.maxTiles !== undefined) out.maxTiles = tiling.maxTiles;
  if (tiling.zones !== undefined) out.zones = Object.fromEntries(Object.entries(tiling.zones));
  return out;
}

function cleanParams(params: ImportParams): ImportParams {
  const out: ImportParams = { side: params.side, margin: params.margin, minPieceSize: params.minPieceSize, projection: params.projection };
  if (params.gapFill !== undefined) out.gapFill = params.gapFill;
  if (params.contextGap !== undefined) out.contextGap = params.contextGap;
  if (params.exclaveReach !== undefined) out.exclaveReach = params.exclaveReach;
  if (params.enclosedReach !== undefined) out.enclosedReach = params.enclosedReach;
  if (params.tiling === false) out.tiling = false;
  else if (params.tiling !== undefined) out.tiling = cleanTiling(params.tiling);
  if (params.crop !== undefined) out.crop = { x: params.crop.x, y: params.crop.y, width: params.crop.width, height: params.crop.height };
  if (params.absorbContextSlivers !== undefined) out.absorbContextSlivers = params.absorbContextSlivers;
  return out;
}

/** FR-958, FR-592: the plain JSON curation file of a state, with the members the browser form writes in schema order. */
export function curationFile(state: ImportState): CurationFile {
  const territoryBy = cleanGroup(state.territoryBy, false);
  const factionBy = cleanGroup(state.factionBy, true);
  const file: CurationFile = {
    primary: state.primary,
    context: [],
    columns: { key: state.columns.key, name: [...state.columns.name] },
    select: state.select.map(cleanFilter),
    exclude: [...state.exclude],
    params: cleanParams(state.params),
    units: recordOf(state.units, cleanUnit),
    ...(territoryBy === undefined ? {} : { territoryBy }),
    territoryNames: Object.fromEntries(Object.entries(state.territoryNames)),
    ...(state.territoryNamesEn === undefined ? {} : { territoryNamesEn: Object.fromEntries(Object.entries(state.territoryNamesEn)) }),
    factions: state.factions.map(cleanFaction),
    ...(factionBy === undefined ? {} : { factionBy }),
    seas: state.seas.map(cleanSea),
    insets: [],
  };
  return file;
}

/** The tiling of the schema: `zones` is a Map there, a record in the state. */
function parsedTiling(tiling: ImportTiling): NonNullable<Exclude<Params['tiling'], false>> {
  const out: NonNullable<Exclude<Params['tiling'], false>> = { zones: new Map(Object.entries(tiling.zones ?? {})) };
  if (tiling.targetTiles !== undefined) out.targetTiles = tiling.targetTiles;
  if (tiling.tileKm !== undefined) out.tileKm = tiling.tileKm;
  if (tiling.openTileKm !== undefined) out.openTileKm = tiling.openTileKm;
  if (tiling.farTileKm !== undefined) out.farTileKm = tiling.farTileKm;
  if (tiling.coastBandKm !== undefined) out.coastBandKm = tiling.coastBandKm;
  if (tiling.reachKm !== undefined) out.reachKm = tiling.reachKm;
  if (tiling.maxTiles !== undefined) out.maxTiles = tiling.maxTiles;
  return out;
}

/**
 * FR-958: the parsed curation the importer and the worker read, as `parseCuration` would give it for `curationFile`:
 * `units` and `territoryNames` are Maps. The state's own values are copied, never shared with the result.
 */
export function curationOf(state: ImportState): Curation {
  const file = curationFile(state);
  const params: Params = {
    side: file.params.side,
    margin: file.params.margin,
    minPieceSize: file.params.minPieceSize,
    projection: file.params.projection,
    ...(file.params.gapFill === undefined ? {} : { gapFill: file.params.gapFill }),
    ...(file.params.contextGap === undefined ? {} : { contextGap: file.params.contextGap }),
    ...(file.params.exclaveReach === undefined ? {} : { exclaveReach: file.params.exclaveReach }),
    ...(file.params.enclosedReach === undefined ? {} : { enclosedReach: file.params.enclosedReach }),
    ...(file.params.tiling === undefined ? {} : { tiling: file.params.tiling === false ? false : parsedTiling(file.params.tiling) }),
    ...(file.params.crop === undefined ? {} : { crop: { ...file.params.crop } }),
    ...(file.params.absorbContextSlivers === undefined ? {} : { absorbContextSlivers: file.params.absorbContextSlivers }),
  };
  const curation: Curation = {
    primary: file.primary,
    context: [],
    columns: file.columns,
    select: file.select,
    exclude: file.exclude,
    params,
    units: new Map(Object.entries(file.units)),
    territoryNames: new Map(Object.entries(file.territoryNames)),
    factions: file.factions,
    seas: file.seas,
    insets: [],
  };
  if (file.territoryBy !== undefined) curation.territoryBy = file.territoryBy;
  if (file.factionBy !== undefined) curation.factionBy = file.factionBy;
  if (file.territoryNamesEn !== undefined) curation.territoryNamesEn = new Map(Object.entries(file.territoryNamesEn));
  return curation;
}

/** FR-958: the deterministic JSON text of the curation file: two-space indent, UTF-8 text, one final newline. */
export function curationJson(state: ImportState): string {
  return JSON.stringify(curationFile(state), null, 2) + '\n';
}

/** FR-959: the bytes to export as the local curation file. */
export function encodeCuration(state: ImportState): Uint8Array {
  return new TextEncoder().encode(curationJson(state));
}

/** What the browser refuses in a parsed curation beyond the schema (FR-958: no context, flags or tiling names; FR-965 side cap). Insets are allowed for library maps (spec 052 map library). */
export interface BrowserCurationCheck {
  readonly errors: CurationError[];
  readonly sideTooLarge?: { readonly side: number; readonly cap: number };
}

/** FR-958, FR-965, spec 052 map library: the parts of a saved curation the v1 browser form cannot run. Insets and (for library maps) one context are allowed. Pure. */
export function checkBrowserCuration(curation: Curation, allowContext = false): BrowserCurationCheck {
  const errors: CurationError[] = [];
  if (!allowContext && curation.context.length > 0) errors.push({ kind: 'invalid-curation', path: 'context' });
  if (allowContext && curation.context.length > 1) errors.push({ kind: 'invalid-curation', path: 'context' });
  if (curation.flags !== undefined) errors.push({ kind: 'invalid-curation', path: 'flags' });
  const tiling = curation.params.tiling;
  if (tiling !== false && tiling !== undefined && tiling.names !== undefined) errors.push({ kind: 'invalid-curation', path: 'params.tiling.names' });
  curation.insets.forEach((inset, index) => {
    if (inset.scale !== undefined && (!Number.isFinite(inset.scale) || inset.scale <= 0 || inset.scale > 1)) {
      errors.push({ kind: 'invalid-curation', path: `insets[${index}].scale` });
    }
  });
  if (curation.params.side > SIDE_MAX) return { errors, sideTooLarge: { side: curation.params.side, cap: SIDE_MAX } };
  return { errors };
}

function stateTiling(tiling: NonNullable<Exclude<Params['tiling'], false>>): ImportTiling {
  const out: ImportTiling = {};
  if (tiling.targetTiles !== undefined) out.targetTiles = tiling.targetTiles;
  if (tiling.tileKm !== undefined) out.tileKm = tiling.tileKm;
  if (tiling.openTileKm !== undefined) out.openTileKm = tiling.openTileKm;
  if (tiling.farTileKm !== undefined) out.farTileKm = tiling.farTileKm;
  if (tiling.coastBandKm !== undefined) out.coastBandKm = tiling.coastBandKm;
  if (tiling.reachKm !== undefined) out.reachKm = tiling.reachKm;
  if (tiling.maxTiles !== undefined) out.maxTiles = tiling.maxTiles;
  if (tiling.zones.size > 0) out.zones = Object.fromEntries(tiling.zones);
  return out;
}

function groupOf(rule: GroupBy | undefined): GroupBy | undefined {
  if (rule === undefined) return undefined;
  const out: GroupBy = { property: rule.property };
  if (rule.nameProperty !== undefined) out.nameProperty = rule.nameProperty;
  if (rule.noOwner !== undefined) out.noOwner = [...rule.noOwner];
  return out;
}

/** FR-959: the editable state of a parsed curation, with its Map layers as records. */
export function stateOfCuration(curation: Curation, mapName = ''): ImportState {
  const params: ImportParams = {
    side: curation.params.side,
    margin: curation.params.margin,
    minPieceSize: curation.params.minPieceSize,
    projection: curation.params.projection,
    ...(curation.params.gapFill === undefined ? {} : { gapFill: curation.params.gapFill }),
    ...(curation.params.contextGap === undefined ? {} : { contextGap: curation.params.contextGap }),
    ...(curation.params.exclaveReach === undefined ? {} : { exclaveReach: curation.params.exclaveReach }),
    ...(curation.params.enclosedReach === undefined ? {} : { enclosedReach: curation.params.enclosedReach }),
    ...(curation.params.tiling === undefined ? {} : { tiling: curation.params.tiling === false ? false : stateTiling(curation.params.tiling) }),
    ...(curation.params.crop === undefined ? {} : { crop: { ...curation.params.crop } }),
    ...(curation.params.absorbContextSlivers === undefined ? {} : { absorbContextSlivers: curation.params.absorbContextSlivers }),
  };
  const territoryBy = groupOf(curation.territoryBy);
  const factionBy = groupOf(curation.factionBy);
  const state: ImportState = {
    mapName,
    primary: curation.primary,
    columns: { key: curation.columns.key, name: [...curation.columns.name] },
    select: curation.select.map(cleanFilter),
    exclude: [...curation.exclude],
    params,
    units: recordOf(Object.fromEntries(curation.units), cleanUnit),
    territoryNames: Object.fromEntries(curation.territoryNames),
    factions: curation.factions.map(cleanFaction),
    seas: curation.seas.map(cleanSea),
  };
  if (territoryBy !== undefined) state.territoryBy = territoryBy;
  if (factionBy !== undefined) state.factionBy = factionBy;
  if (curation.territoryNamesEn !== undefined) state.territoryNamesEn = Object.fromEntries(curation.territoryNamesEn);
  return state;
}

/** FR-959: the result of reading a saved curation file: the state, or the failure the UI shows like a worker refusal. */
export type CurationLoad = { ok: true; value: ImportState } | JobFailure;

/**
 * FR-959: reads a saved local curation file into the editable state. The schema is checked first (size cap, then the
 * members); then the browser's restrictions (no context, insets, flags, tiling names; side up to 4,096) as the worker
 * refuses them. Pure.
 */
export function loadCuration(bytes: Uint8Array, file = 'curation.json', mapName = ''): CurationLoad {
  const parsed = parseCuration(bytes, file);
  if (!parsed.ok) return { ok: false, problem: 'import', stage: 'curation', errors: parsed.errors };
  const check = checkBrowserCuration(parsed.value);
  if (check.errors.length > 0) return { ok: false, problem: 'import', stage: 'curation', errors: check.errors };
  // The editable browser form cannot represent insets: a saved curation that has them is still refused here.
  if (parsed.value.insets.length > 0) return { ok: false, problem: 'import', stage: 'curation', errors: [{ kind: 'invalid-curation', path: 'insets' }] };
  if (check.sideTooLarge !== undefined) return { ok: false, problem: 'side-too-large', ...check.sideTooLarge };
  return { ok: true, value: stateOfCuration(parsed.value, mapName) };
}

/** FR-959: `loadCuration` for a curation file read as UTF-8 text. */
export function loadCurationText(text: string, file = 'curation.json', mapName = ''): CurationLoad {
  return loadCuration(new TextEncoder().encode(text), file, mapName);
}
