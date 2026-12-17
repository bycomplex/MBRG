import type { PresentationData } from '@mbrg/shared';
import { buildMapData } from './adjacency';
import { checkGrouping } from './grouping';
import { own } from './errors';
import { formatJson } from './json';
import { numberEntries } from './numbering';
import { cleanupPieces, labelPieces } from './pieces';
import { toRgb } from './png-check';
import { growFootprints, type Grown } from './footprint';
import { frameFor, planeFor, projectionCenter, robinsonFrame, toPixel } from './projection';
import { rasterize, type RasterLayer } from './rasterize';
import { toPixelPolygons } from './rings';
import { formatReport, summariseEnclosed } from './report';
import { assignSeaZonesDetailed, seedPixels } from './sea';
import { selfCheck } from './self-check';
import { packFlagAtlas, type FlagAtlas, type FlagPackerError } from './flag-atlas';
import { buildPresentation, type PresentationFlags } from './presentation';
import type {
  BuildInputs,
  BuildOutcome,
  PngCodec,
  PreviewEntry,
  PreviewSource,
  SourceFeature,
} from './types';

/**
 * FR-112..FR-126: the whole build from in-memory inputs to in-memory outputs. The PNG codec is a
 * parameter so this stays free of files, clock and randomness (NFR-14); it takes no seed or round
 * (FR-112). Steps: grouping check, numbering, projection and frame, rasterization, sea seeds and
 * sea zones, piece cleanup, map data, presentation data, PNG, self-check, JSON and report.
 * A failure carries a preview only when it happens after rasterization (FR-123).
 */
export function buildInMemory(inputs: BuildInputs, codec: PngCodec): BuildOutcome {
  const grouping = checkGrouping(inputs.grouping, inputs.provinces, inputs.countries);
  if (grouping.length > 0) return { ok: false, errors: grouping };

  const plan = numberEntries(inputs.grouping, inputs.seeds);
  const { width, margin, minPieceSize } = inputs.params;

  // Spec 050 FR-909, FR-912: optional flag atlas (packed before any pixel work; flags errors are an invalid input).
  const flagError = (reason: string): BuildOutcome => ({ ok: false, errors: [{ kind: 'invalid-input', reason }] });
  const packerReason = (error: FlagPackerError): string => `flags: ${error.kind}${'flag' in error ? ' ' + error.flag : ''}`;
  let flagAtlas: FlagAtlas | undefined;
  let presentationFlags: PresentationFlags | undefined;
  const mapping = inputs.flags?.mapping;
  if (mapping !== undefined) {
    const factionKeys = new Set(plan.factions.map((f) => f.country));
    for (const key of Object.keys(mapping).sort()) {
      if (!factionKeys.has(key)) return flagError(`flags: unknown faction ${key}`);
      const flagKey = mapping[key];
      if (typeof flagKey !== 'string' || flagKey === '') return flagError(`flags: invalid flag for ${key}`);
    }
    const used = plan.factions.filter((f) => Object.hasOwn(mapping, f.country)).map((f) => [f.country, mapping[f.country]!] as const);
    if (used.length > 0) {
      if (codec.rgba === undefined) return flagError('flags: codec has no rgba support');
      const bytesOf = new Map<string, Uint8Array>();
      for (const source of inputs.flags?.sources ?? []) if (!bytesOf.has(source.key)) bytesOf.set(source.key, source.bytes);
      const sources: { key: string; bytes: Uint8Array }[] = [];
      const seen = new Set<string>();
      for (const [, flagKey] of used) {
        if (seen.has(flagKey)) continue;
        seen.add(flagKey);
        const bytes = bytesOf.get(flagKey);
        if (bytes === undefined) return flagError(`flags: missing source ${flagKey}`);
        sources.push({ key: flagKey, bytes });
      }
      const packed = packFlagAtlas(sources, codec.rgba);
      if (!packed.ok) return flagError(packerReason(packed.errors[0]!));
      flagAtlas = packed.value;
      const slots = new Map<string, number>();
      for (const [factionKey, flagKey] of used) slots.set(factionKey, flagAtlas.slots.get(flagKey)!);
      presentationFlags = { factionSlots: slots, descriptor: flagAtlas.descriptor };
    }
  }

  // Source provinces by province code (the first feature of a code, as the presentation uses).
  const byCode = new Map<string, SourceFeature>();
  for (const feature of inputs.provinces) {
    const code = own(feature.props, 'adm1_code');
    if (typeof code === 'string' && !byCode.has(code)) byCode.set(code, feature);
  }
  const featuresOf = (codes: readonly string[]): SourceFeature[] =>
    codes.flatMap((code) => {
      const feature = byCode.get(code);
      return feature === undefined ? [] : [feature];
    });
  const landFeatures = plan.land.map((land) => featuresOf(land.provinces));

  // FR-114: projection centre and frame from the vertices of the non-excluded provinces.
  const vertices: [number, number][] = [];
  for (const features of landFeatures) {
    for (const feature of features) {
      for (const polygon of feature.polygons) {
        vertices.push(...polygon.outer.coords);
        for (const hole of polygon.holes) vertices.push(...hole.coords);
      }
    }
  }
  // FR-699: Robinson keeps the central meridian 0 (a whole-planet map); the Lambert centre is the midpoint rule.
  const robinson = inputs.params.projection === 'robinson';
  const center = robinson ? { lon0: 0, lat0: 0 } : projectionCenter(vertices);
  const plane = planeFor(inputs.params.projection, center);
  // FR-706: a Robinson image is as tall as the globe; every other build is a W x W square.
  const projected = vertices.map(([lon, lat]): [number, number] => plane(lon, lat));
  const rectangle = robinson ? robinsonFrame(projected, margin, width) : undefined;
  const frame = rectangle?.frame ?? frameFor(projected, margin);
  const height = rectangle?.height ?? width;
  const toUV = (lon: number, lat: number): [number, number] => {
    const [px, py] = plane(lon, lat);
    const at = toPixel(frame, width, px, py);
    return [at.u, at.v];
  };

  // FR-115: land territories in map order, then other land (other land and excluded provinces).
  const layers: RasterLayer[] = plan.land.map((land, i) => ({
    value: land.id,
    polygons: toPixelPolygons(landFeatures[i]!, toUV),
  }));
  layers.push({
    value: 0,
    polygons: toPixelPolygons([...inputs.otherLand, ...featuresOf(inputs.grouping.excluded)], toUV),
  });
  const rasterAll = rasterize(width, layers, height);

  // FR-705: a land unit under the minimum footprint grows around its centre (the layers are the land units in map order)
  const { minFootprint } = inputs.params;
  let rasterized = rasterAll;
  let grown: Grown[] = [];
  if (minFootprint !== undefined) {
    const anchors = plan.land.map((_, i): [number, number] => {
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const polygon of layers[i]!.polygons) {
        for (const [u, v] of polygon.outer.coords) {
          sx += u;
          sy += v;
          n++;
        }
      }
      return n === 0 ? [0, 0] : [sx / n, sy / n];
    });
    const result = growFootprints(width, rasterAll, plan.land.map((land) => land.id), anchors, minFootprint);
    rasterized = result.pixels;
    grown = result.grown;
  }

  const entries: PreviewEntry[] = [
    ...plan.land.map((land): PreviewEntry => ({ id: land.id, kind: 'land', owner: land.owner })),
    ...plan.sea.map((sea): PreviewEntry => ({ id: sea.id, kind: 'sea' })),
  ];
  const previewOf = (pixels: Uint32Array): PreviewSource => ({
    width,
    pixels,
    factions: plan.factions.map((f) => (f.color === undefined ? { id: f.id } : { id: f.id, color: f.color })),
    entries,
  });

  // FR-116: sea zones.
  const seeds = seedPixels(inputs.seeds, center, frame, width, rasterized, plane);
  if (!seeds.ok) return { ok: false, errors: seeds.errors, preview: previewOf(rasterized) };
  const { pixels: assigned, enclosed } = assignSeaZonesDetailed(width, rasterized, seeds.value, plan.sea.map((s) => s.id));

  // FR-117: pieces smaller than S.
  const cleaned = cleanupPieces(width, assigned, entries, minPieceSize);
  if (!cleaned.ok) return { ok: false, errors: cleaned.errors, preview: previewOf(assigned) };
  const pixels = cleaned.value.pixels;

  // FR-118, FR-121, FR-105, FR-122.
  const map = buildMapData(width, pixels, plan);
  const presentation = buildPresentation(plan, inputs.countries, inputs.provinces, presentationFlags);
  const png = codec.encode(width, height, toRgb(pixels));
  const errors = selfCheck(map, presentation, width, pixels, png, codec, height);
  if (errors.length > 0) return { ok: false, errors, preview: previewOf(pixels) };

  // FR-124: the report facts from the final id image.
  const { pieces } = labelPieces(width, pixels);
  const pieceCount = new Map<number, number>();
  let smallestPiece = Infinity;
  for (const piece of pieces) {
    pieceCount.set(piece.value, (pieceCount.get(piece.value) ?? 0) + 1);
    if (piece.size < smallestPiece) smallestPiece = piece.size;
  }
  const report = formatReport({
    version: inputs.meta.version,
    width,
    height,
    grown,
    center,
    ...(robinson ? { projection: 'robinson' as const } : {}),
    frame,
    factions: plan.factions.length,
    landTerritories: plan.land.length,
    seaZones: plan.sea.length,
    smallestPiece,
    reassigned: cleaned.value.reassigned,
    excluded: inputs.grouping.excluded,
    multiPiece: [...pieceCount]
      .filter(([, n]) => n > 1)
      .sort((a, b) => a[0] - b[0])
      .map(([entry, n]) => ({ entry, pieces: n })),
    enclosed: summariseEnclosed(enclosed),
  });

  return {
    ok: true,
    map,
    presentation: presentation as PresentationData,
    pixels,
    width,
    height,
    files: {
      map: formatJson(map),
      presentation: formatJson(presentation),
      image: png,
      ...(flagAtlas === undefined ? {} : { flags: flagAtlas.bytes }),
    },
    report,
    preview: previewOf(pixels),
  };
}
