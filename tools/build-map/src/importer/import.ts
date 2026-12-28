import { withoutBadEnglishNames, type MapData } from '@mbrg/shared';
import { buildMapData } from '../core/adjacency';
import { formatJson } from '../core/json';
import type { CleanupError, Reassignment } from '../core/pieces';
import { toRgb } from '../core/rgb';
import type { EnclosedSet } from '../core/sea';
import { checkData, selfCheck } from '../core/self-check';
import type { BuildError, BuildFiles, BuiltPresentation, PngCodec } from '../core/types';
import { packFlagAtlas, FLAG_SOURCE_MAX_BYTES, type FlagAtlas, type FlagSource, type RgbaCodec } from '../core/flag-atlas';
import { checkCuration, type CurationPlan, type CurationStageError } from './check-curation';
import { usedProperties, type Curation } from './curation';
import { WATER } from '../core/rasterize';
import { closeContextGaps, defaultContextGap } from './context-gap';
import { absorbContextSlivers } from './context-slivers';
import { bridgeExclaves, DEFAULT_EXCLAVE_REACH, EXCLAVE_LINKS, type Bridge, type UnreachableExclave } from './exclave';
import { makeGapFill, type FilledSet } from './gap-fill';
import { belowMinSize, cleanPieces, type BelowMinSize, type TerritoryInfo } from './min-size';
import { withPreviewColors } from './preview-colors';
import { numberMap, type ImportNumbering } from './numbering';
import { checkSpacing, runTiling, tilingParams, unknownSeas, type TilingDetails, type TilingStepError } from './tiling-step';
import { composePixels } from './pixels';
import { readSource, readSources, type SourceCaps, type SourceInput } from './read-source';
import { assignSea, defaultEnclosedReach, type LakeSet, type SeaSeedError, type SeaZone } from './sea-sources';
import type { ReadSource, SourceError } from './types';
import { buildViews, type InsetError, type ViewError, type ViewItem, type ViewSet } from './views';
import type { PreviewEntry, PreviewSource } from '../core/types';

/** FR-608: the stages of an import after the files are read, in the order they are checked. */
export type ImportStage = 'sources' | 'curation' | 'projection' | 'pixels' | 'self-check';

/** Every error an import can report after the files are read. */
export type ImportError = SourceError | CurationStageError | ViewError | InsetError | SeaSeedError | BelowMinSize | CleanupError | UnreachableExclave | BuildError | TilingStepError;

/** What the conversion takes: the parsed curation and the bytes of its sources; no PNG encoding (spec 052 FR-956). */
export interface ConvertInput {
  curation: Curation;
  /** The primary source, then the context sources in the curation's order; `file` is the label for errors. */
  primary: SourceInput;
  context: readonly SourceInput[];
  /** FR-694: the names file of the tiling, when `params.tiling.names` is given. */
  names?: SourceInput;
  /** Spec 050 FR-909: PNG bytes of every flag key of the curation's `flags.mapping` (read by the command). */
  flagSources?: readonly FlagSource[];
  /** Spec 050: the RGBA codec that packs the flag atlas; without it a curation with flags fails. */
  flagCodec?: RgbaCodec;
  /** Spec 052 FR-965: tighter source caps than the command's (the browser's). */
  caps?: Partial<SourceCaps>;
  /** Spec 052 FR-961: told each stage as it starts. */
  onStage?: (stage: ImportStage) => void;
  /** Spec 052 map library: refuse a crop that leaves a neighborless territory instead of dropping stray sea pieces. */
  rejectOrphanSea?: boolean;
}

/** What the import core takes: the parsed curation and the bytes of its sources, the PNG codec injected (NFR-134). */
export interface ImportInput extends Omit<ConvertInput, 'flagCodec' | 'caps' | 'onStage'> {
  codec: PngCodec;
}

/** The facts of a successful import that the report (FR-609) prints; the report itself is T3.2. */
export interface ImportDetails {
  sources: ReadSource[];
  curation: CurationPlan;
  views: ViewSet;
  numbering: ImportNumbering;
  filled: FilledSet[];
  /** FR-602: the water pixels of strips between a land territory and other land that became other land. */
  /** FR-602: the context gap in force, in pixels (the curation's or the default of the map's pixel size). */
  contextGap: number;
  contextGapPixels: number;
  /** FR-602: the bridges that linked exclave groups to the main group, in the order they were drawn. */
  bridges: Bridge[];
  enclosed: EnclosedSet[];
  /** FR-603: the reach in force, in pixels (the curation's, or the default of the map's pixel size; 0: no limit). */
  enclosedReach: number;
  /** FR-603: the enclosed water sets with no zone within the reach, made other land. */
  lakes: LakeSet[];
  reassigned: Reassignment[];
  /** Spec 035: the tiling facts for the report; absent when tiling is off (`params.tiling: false`) or the map has no sea. */
  tiling?: TilingDetails;
}

/** FR-608: a failed import names the first stage with errors and lists every error of that stage. */
export type ImportOutcome =
  | {
      ok: true;
      map: MapData;
      presentation: BuiltPresentation;
      pixels: Uint32Array;
      width: number;
      height: number;
      files: BuildFiles;
      details: ImportDetails;
      /** FR-610: the preview of the final assignment. */
      preview: PreviewSource;
    }
  /**
   * FR-610: a failure at or after the pixel steps carries the preview of the last assignment it computed
   * (the water sentinel may still be in it); an earlier failure carries none.
   */
  | { ok: false; stage: ImportStage; errors: ImportError[]; preview?: PreviewSource };

/** A failed import or conversion. */
export type ImportFailure = Extract<ImportOutcome, { ok: false }>;

/** Everything of a successful import but the encoded image: what `buildPackage` and the browser encode. */
export interface Converted {
  ok: true;
  map: MapData;
  presentation: BuiltPresentation;
  pixels: Uint32Array;
  width: number;
  height: number;
  /** Spec 050: the packed flag atlas, when the curation has flags. */
  flags?: Uint8Array;
  details: ImportDetails;
  /** FR-610: the preview of the final assignment. */
  preview: PreviewSource;
}

const fail = (stage: ImportStage, errors: readonly ImportError[]): ImportFailure => ({ ok: false, stage, errors: [...errors] });

/**
 * FR-608, FR-606: the import from bytes to bytes: `convertMap`, the injected PNG encoding and the round-trip check of
 * the self-check.
 */
export function buildPackage(input: ImportInput): ImportOutcome {
  const { codec, ...rest } = input;
  const converted = convertMap({ ...rest, ...(codec.rgba === undefined ? {} : { flagCodec: codec.rgba }) });
  if (!converted.ok) return converted;
  const { map, presentation, pixels, width, height, flags, details, preview } = converted;
  const png = codec.encode(width, height, toRgb(pixels));
  const errors = selfCheck(map, presentation, width, pixels, png, codec, height);
  if (errors.length > 0) return { ok: false, stage: 'self-check', errors, preview };
  const files: BuildFiles = { map: formatJson(map), presentation: formatJson(presentation), image: png, ...(flags === undefined ? {} : { flags }) };
  return { ok: true, map, presentation, pixels, width, height, files, details, preview };
}

/**
 * FR-608: the import from bytes to pixels, map and presentation data. The stages run in this order and the first one with errors stops
 * the run with all of its errors: the sources (caps first), the curation (FR-599, which also stops the import before any
 * projection), the projection and the insets, the pixel steps (composition, sea, gap fill, minimum piece, cleanup),
 * and the self-check of 003b on the final map, presentation data, id image values and encoded PNG. The usage, output
 * folder and file-reading stages belong to the command. Pure: the same bytes give the same files; nothing is read or
 * written here, and no pixel buffer exists before the curation stage and the views succeed (NFR-135).
 */
export function convertMap(input: ConvertInput): Converted | ImportFailure {
  const { curation, flagCodec, onStage } = input;
  const { params } = curation;
  const caps = input.caps === undefined ? {} : { caps: input.caps };

  onStage?.('sources');
  const read = readSources([{ ...input.primary, usedProperties: usedProperties(curation) }, ...input.context.map((c) => ({ ...c, usedProperties: [] }))], {
    usedProperties: [],
    ...caps,
  });
  if (!read.ok) return fail('sources', read.errors);
  const sources = read.value;
  const primary = sources[0]!;
  const contexts = sources.slice(1);

  onStage?.('curation');
  const stage = checkCuration(primary.features, curation);
  if (!stage.ok) return fail('curation', stage.errors);
  const plan = stage.value;
  // FR-670: tiling is on unless the curation says `false`; its basin names and its names file are checked with the curation.
  const tilingOn = tilingParams(params);
  if (tilingOn !== undefined) {
    const unknown = unknownSeas(tilingOn, [...curation.seas.map((s) => s.name), ...plan.territories.filter((t) => t.kind === 'sea').map((t) => t.name ?? '')]);
    if (unknown.length > 0) return fail('curation', unknown);
  }

  // Spec 050 FR-909, FR-912: optional curated flag mapping, packed before any projection or pixel work.
  const curatedFlags = curation.flags;
  let flagAtlas: FlagAtlas | undefined;
  const flagSlots = new Map<string, number>();
  if (curatedFlags !== undefined && curatedFlags.mapping.size > 0) {
    const factionKeys = new Set(plan.factions.map((f) => f.key));
    for (const key of [...curatedFlags.mapping.keys()].sort()) {
      if (!factionKeys.has(key)) return fail('curation', [{ kind: 'invalid-curation', path: `flags.mapping.${key}` }]);
    }
    if (flagCodec === undefined) return fail('sources', [{ kind: 'invalid-source', file: 'flags.png', reason: 'unreadable' }]);
    const bytesOf = new Map<string, Uint8Array>();
    for (const source of input.flagSources ?? []) if (!bytesOf.has(source.key)) bytesOf.set(source.key, source.bytes);
    const sources: FlagSource[] = [];
    const seen = new Set<string>();
    for (const faction of plan.factions) {
      const flagKey = curatedFlags.mapping.get(faction.key);
      if (flagKey === undefined || seen.has(flagKey)) continue;
      seen.add(flagKey);
      const bytes = bytesOf.get(flagKey);
      if (bytes === undefined) return fail('sources', [{ kind: 'invalid-source', file: `${flagKey}.png`, reason: 'unreadable' }]);
      sources.push({ key: flagKey, bytes });
    }
    if (sources.length > 0) {
      const packed = packFlagAtlas(sources, flagCodec);
      if (!packed.ok) {
        const error = packed.errors[0]!;
        if (error.kind === 'flag-too-large') {
          return fail('sources', [{ kind: 'source-too-large', file: `${error.flag}.png`, what: 'bytes', cap: FLAG_SOURCE_MAX_BYTES, found: error.bytes }]);
        }
        if (error.kind === 'flag-bad-format') return fail('sources', [{ kind: 'invalid-source', file: `${error.flag}.png`, reason: 'not-png' }]);
        if (error.kind === 'flag-invalid-png') return fail('sources', [{ kind: 'invalid-source', file: `${error.flag}.png`, reason: 'invalid-png' }]);
        if (error.kind === 'flag-atlas-too-large') {
          return fail('sources', [{ kind: 'source-too-large', file: 'flags.png', what: 'bytes', cap: FLAG_SOURCE_MAX_BYTES, found: error.bytes }]);
        }
        return fail('curation', [{ kind: 'invalid-curation', path: 'flags.mapping' }]);
      }
      flagAtlas = packed.value;
      for (const faction of plan.factions) {
        const flagKey = curatedFlags.mapping.get(faction.key);
        if (flagKey !== undefined) flagSlots.set(faction.key, flagAtlas.slots.get(flagKey)!);
      }
    }
  }

  // Projection and insets: other land is every context feature and every excluded or unselected primary unit.
  const others: ViewItem[] = [
    ...contexts.flatMap((source) => source.features.map((f): ViewItem => ({ origin: { file: source.file, feature: f.index }, polygons: f.polygons }))),
    ...plan.selection.other.map((u): ViewItem => ({ origin: { unit: u.key }, polygons: u.polygons })),
  ];
  onStage?.('projection');
  const views = buildViews({ selected: plan.selection.selected, others, params, insets: curation.insets });
  if (!views.ok) return fail('projection', views.errors);
  if (tilingOn !== undefined) {
    // FR-670: a spacing under 3 pixels or over the frame side is a curation error, known once the frame is
    const frameKm = views.value.main.frame.side * 6371;
    const bad = checkSpacing(tilingOn, frameKm / params.side, frameKm);
    if (bad.length > 0) return fail('projection', bad);
  }

  let namesRead: ReadSource | undefined;
  if (tilingOn?.names !== undefined) {
    if (input.names === undefined) return fail('sources', [{ kind: 'invalid-curation', path: 'params.tiling.names' }]);
    const names = readSource({ ...input.names, usedProperties: tilingOn.names.nameProperty }, { usedProperties: [], ...caps });
    if (!names.ok) return fail('sources', names.errors);
    namesRead = names.value;
  }
  const baseNumbering = numberMap({ territories: plan.territories, factions: plan.factions, factionOf: plan.factionOf, seas: curation.seas, ...(curation.territoryNamesEn === undefined ? {} : { territoryNamesEn: curation.territoryNamesEn }) });
  let numbering: ImportNumbering = baseNumbering;
  /** FR-610: the preview of the last assignment computed; the piece entries are in map order. */
  const previewOf = (pixels: Uint32Array, width: number = params.side, height: number = params.side): PreviewSource => ({
    width,
    ...(height === width ? {} : { height }),
    pixels,
    factions: withPreviewColors(numbering.factions.map((f) => (f.color === undefined ? { id: f.id } : { id: f.id, color: f.color }))),
    entries: numbering.pieceEntries.map((e): PreviewEntry => (e.kind === 'land' ? { id: e.id, kind: 'land', owner: e.owner } : { id: e.id, kind: 'sea' })),
  });
  onStage?.('pixels');
  const contextMask = params.absorbContextSlivers === true ? new Uint8Array(params.side * params.side) : undefined;
  const raster = composePixels({
    views: views.value,
    land: numbering.land.map((l) => ({ value: l.id, units: l.territory.units })),
    seas: numbering.sea.flatMap((s) => (s.territory === undefined ? [] : [{ value: s.id, units: s.territory.units }])),
    context: contexts.flatMap((source) => source.features.map((f) => f.polygons)),
    other: plan.selection.other,
    ...(contextMask === undefined ? {} : { contextMask }),
  });
  if (!raster.ok) return fail('projection', raster.errors);

  // FR-601: an inset that names a sea gives all the water inside its rectangle to that zone
  curation.insets.forEach((inset, i) => {
    if (inset.sea === undefined) return;
    const zone = numbering.sea.find((s) => s.seed !== undefined && curation.seas[s.seed]?.name === inset.sea);
    const view = views.value.insets[i];
    if (zone === undefined || view === undefined) return;
    const { x, y, w, h } = view.rect;
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        if (raster.value[row * params.side + col] === WATER) raster.value[row * params.side + col] = zone.id;
      }
    }
  });

  // Pixel steps: the sea (gap fill between the isolation and the zones), the minimum piece, the cleanup.
  const landCount = numbering.land.length;
  const pixelKm = (views.value.main.frame.side / params.side) * 6371;
  const contextGap = params.contextGap ?? defaultContextGap(pixelKm);
  const enclosedReach = params.enclosedReach ?? defaultEnclosedReach(pixelKm);
  let insetMask: Uint8Array | undefined;
  if (views.value.insets.length > 0) {
    insetMask = new Uint8Array(params.side * params.side);
    for (const inset of views.value.insets) {
      const { x, y, w, h } = inset.rect;
      for (let row = y; row < y + h; row++) insetMask.fill(1, row * params.side + x, row * params.side + x + w);
    }
  }
  const contextGapPixels = closeContextGaps(params.side, raster.value, contextGap, (value) => value >= 1 && value <= landCount, insetMask);
  const zones: SeaZone[] = numbering.sea.map((s) => (s.seed === undefined ? { id: s.id } : { id: s.id, seed: curation.seas[s.seed]! }));
  const fill = params.gapFill === undefined ? undefined : makeGapFill(params.side, params.gapFill, (value) => value >= 1 && value <= landCount);
  const water = assignSea({ views: views.value, pixels: raster.value, zones, enclosedReach, ...(fill === undefined ? {} : { between: fill.between }) });
  if (!water.ok) return { ok: false, stage: 'pixels', errors: water.errors, preview: previewOf(raster.value) };

  const basinTerritories: TerritoryInfo[] = [
    ...numbering.land.map((l) => ({ id: l.id, key: l.territory.key, name: l.territory.name ?? '' })),
    ...numbering.sea.flatMap((s) => (s.territory === undefined ? [] : [{ id: s.id, key: s.territory.key, name: s.territory.name ?? '' }])),
  ];
  let waterPixels = water.value.pixels;
  let enclosed = water.value.enclosed;
  let tilingDetails: TilingDetails | undefined;
  // Spec 035, FR-673: tiling runs after the water pass and before the minimum-piece check and the cleanup; the check
  // still runs on the basins first (a sea territory with no piece of S pixels fails as 028 FR-604 says).
  if (tilingOn !== undefined && numbering.sea.length > 0) {
    const below = belowMinSize(params.side, waterPixels, basinTerritories, params.minPieceSize);
    if (below.length > 0) return { ok: false, stage: 'pixels', errors: below, preview: previewOf(waterPixels) };
    const tiled = runTiling({ params, tiling: tilingOn, numbering, views: views.value, pixels: waterPixels, width: params.side, minPieceSize: params.minPieceSize, ...(namesRead === undefined ? {} : { names: namesRead }) });
    if (!tiled.ok) return { ok: false, stage: 'pixels', errors: tiled.errors, preview: previewOf(waterPixels) };
    const basinFirst = tiled.value.details.firstTile;
    // the enclosed-water report names a zone by the first tile of the basin it joined
    enclosed = enclosed.map((e) => ({ ...e, zone: basinFirst[e.zone - (landCount + 1)] ?? e.zone }));
    waterPixels = tiled.value.pixels;
    numbering = tiled.value.numbering;
    tilingDetails = tiled.value.details;
  }
  const territories: TerritoryInfo[] =
    tilingDetails === undefined
      ? basinTerritories
      : [...basinTerritories.slice(0, landCount), ...numbering.sea.map((s) => ({ id: s.id, key: s.name ?? '', name: s.name ?? '' }))];
  const cleaned = cleanPieces(params.side, waterPixels, numbering.pieceEntries, territories, params.minPieceSize);
  if (!cleaned.ok) return { ok: false, stage: 'pixels', errors: cleaned.errors, preview: previewOf(waterPixels) };
  let pixels = cleaned.value.pixels;
  let reassigned = cleaned.value.reassigned;

  // FR-602: a group of territories that touches the rest of the map nowhere is linked to its nearest territories, then the pieces are cleaned again
  const bridged = bridgeExclaves({
    width: params.side,
    pixels,
    landIds: numbering.land.map((l) => l.id),
    seaIds: numbering.sea.map((s) => s.id),
    reach: params.exclaveReach ?? DEFAULT_EXCLAVE_REACH,
    links: EXCLAVE_LINKS,
  });
  if (!bridged.ok) {
    const nameOf = new Map(territories.map((t) => [t.id, t.name]));
    const errors = bridged.errors.map((e) => ({ ...e, names: e.territories.map((id) => nameOf.get(id) ?? String(id)) }));
    return { ok: false, stage: 'pixels', errors, preview: previewOf(pixels) };
  }
  if (bridged.bridges.length > 0) {
    const again = cleanPieces(params.side, pixels, numbering.pieceEntries, territories, params.minPieceSize);
    if (!again.ok) return { ok: false, stage: 'pixels', errors: again.errors, preview: previewOf(pixels) };
    pixels = again.value.pixels;
    reassigned = [...reassigned, ...again.value.reassigned];
  }

  // Spec 052 historical maps: small coastal context slivers touching or near a faction go to that faction.
  if (contextMask !== undefined && params.absorbContextSlivers === true) {
    absorbContextSlivers({ side: params.side, pixels, contextMask, landCount, pixelKm });
  }

  // Spec 052 map library: optional final crop of the full W x W raster. Same pixel values and scale, subset only.
  let outPixels = pixels;
  let outWidth = params.side;
  let outHeight = params.side;
  let outNumbering = numbering;
  const crop = params.crop;
  const filterNumbering = (base: ImportNumbering, ids: ReadonlySet<number>): ImportNumbering => {
    const sea = base.sea.filter((s) => ids.has(s.id));
    const keptSea = new Set(sea.map((s) => s.id));
    return {
      ...base,
      sea,
      plan: { ...base.plan, sea: base.plan.sea.filter((s) => keptSea.has(s.id)) },
      pieceEntries: base.pieceEntries.filter((e) => e.kind === 'land' || keptSea.has(e.id)),
      presentation: {
        ...base.presentation,
        territories: base.presentation.territories.filter((t) => ids.has(t.id)),
      },
    };
  };
  if (crop !== undefined) {
    const { x, y, width, height } = crop;
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > params.side ||
      y + height > params.side
    ) {
      return { ok: false, stage: 'pixels', errors: [{ kind: 'invalid-curation', path: 'params.crop' }], preview: previewOf(pixels) };
    }
    outPixels = new Uint32Array(width * height);
    for (let row = 0; row < height; row++) {
      const from = (y + row) * params.side + x;
      outPixels.set(pixels.subarray(from, from + width), row * width);
    }
    const present = new Set<number>();
    for (const value of outPixels) if (value !== 0) present.add(value);
    for (const land of numbering.land) {
      if (!present.has(land.id)) {
        return { ok: false, stage: 'pixels', errors: [{ kind: 'invalid-curation', path: 'params.crop.land' }], preview: previewOf(pixels) };
      }
    }
    outNumbering = filterNumbering(numbering, present);
    outWidth = width;
    outHeight = height;
    numbering = outNumbering;
  }

  // FR-606: the package gate of 003b on the final map.
  onStage?.('self-check');
  let map = buildMapData(outWidth, outPixels, outNumbering.plan);
  if (crop !== undefined) {
    for (const entry of map.territories) {
      if (entry.neighbors.length === 0 && (input.rejectOrphanSea === true || !('kind' in entry))) {
        return { ok: false, stage: 'pixels', errors: [{ kind: 'invalid-curation', path: `params.crop.orphan.${entry.id}` }], preview: previewOf(outPixels, outWidth, outHeight) };
      }
    }
    // A crop can cut the open-sea tile network into components that touch no land; they are stray sea pieces that
    // cannot connect to the chosen land, so they disappear like sea zones outside the crop.
    const byId = new Map(map.territories.map((entry) => [entry.id, entry]));
    const seen = new Set<number>();
    const straySea = new Set<number>();
    for (const start of map.territories) {
      if (seen.has(start.id)) continue;
      const stack = [start.id];
      seen.add(start.id);
      const component: number[] = [];
      let hasLand = false;
      while (stack.length > 0) {
        const id = stack.pop()!;
        component.push(id);
        const entry = byId.get(id)!;
        if (!('kind' in entry)) hasLand = true;
        for (const n of entry.neighbors) {
          if (byId.has(n) && !seen.has(n)) {
            seen.add(n);
            stack.push(n);
          }
        }
      }
      if (!hasLand) for (const id of component) straySea.add(id);
    }
    if (straySea.size > 0) {
      for (let i = 0; i < outPixels.length; i++) if (straySea.has(outPixels[i]!)) outPixels[i] = 0;
      const present = new Set<number>();
      for (const value of outPixels) if (value !== 0) present.add(value);
      outNumbering = filterNumbering(numbering, present);
      map = buildMapData(outWidth, outPixels, outNumbering.plan);
      numbering = outNumbering;
    }
  }
  // An English name the server would refuse on upload is left out: the original one is shown instead.
  const named = withoutBadEnglishNames(outNumbering.presentation);
  const presentation: BuiltPresentation =
    flagAtlas === undefined
      ? named
      : {
          ...named,
          factions: named.factions.map((entry) => {
            const faction = outNumbering.factions.find((f) => f.id === entry.id);
            const flag = faction === undefined ? undefined : flagSlots.get(faction.key);
            return flag === undefined ? entry : { ...entry, flag };
          }),
          flags: flagAtlas.descriptor,
        };
  const errors = checkData(map, presentation, outWidth, outPixels, outHeight);
  if (errors.length > 0) return { ok: false, stage: 'self-check', errors, preview: previewOf(outPixels, outWidth, outHeight) };

  return {
    ok: true,
    map,
    presentation,
    pixels: outPixels,
    width: outWidth,
    height: outHeight,
    ...(flagAtlas === undefined ? {} : { flags: flagAtlas.bytes }),
    details: {
      sources,
      curation: plan,
      views: views.value,
      numbering: outNumbering,
      filled: fill?.filled ?? [],
      contextGap,
      contextGapPixels,
      bridges: bridged.bridges,
      enclosed,
      enclosedReach,
      lakes: water.value.lakes,
      reassigned,
      ...(tilingDetails === undefined ? {} : { tiling: tilingDetails }),
    },
    preview: previewOf(outPixels, outWidth, outHeight),
  };
}
