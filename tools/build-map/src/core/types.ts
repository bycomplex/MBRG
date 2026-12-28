import type { FlagsDescriptor, IdImageError, MapData, MapSourceId, PresentationData, PresentationError, Result, ValidationError } from '@mbrg/shared';
import type { FlagSource, RgbaCodec } from './flag-atlas';

/** FR-105: a PNG file that fails the id image file rules. Carries no data. */
export type PngError = { kind: 'invalid-png' };

/** The PNG seam of the builder: bytes <-> raw RGB, never anything else. */
export interface PngCodec {
  encode(width: number, height: number, rgb: Uint8Array): Uint8Array;
  decode(bytes: Uint8Array): Result<{ width: number; height: number; rgb: Uint8Array }, PngError>;
  /** Spec 050: RGBA PNG seam for the flag atlas packer; present on the real codec. */
  rgba?: RgbaCodec;
}

/** The seven builder inputs, in the order FR-112 lists them. */
export type InputName =
  | 'provinces'
  | 'countries'
  | 'otherLand'
  | 'grouping'
  | 'seeds'
  | 'meta'
  | 'params';

/** A ring of [x, y] points: [longitude, latitude] in the source, [u, v] in pixel space. */
export interface Ring {
  coords: [number, number][];
}

/** One polygon: an outer ring and its holes (FR-115). */
export interface SourcePolygon {
  outer: Ring;
  holes: Ring[];
}

/** A source feature: its properties and its polygons (a MultiPolygon has several). */
export interface SourceFeature {
  props: Record<string, unknown>;
  polygons: SourcePolygon[];
}

/** FR-112 country record: properties only; names stay `unknown` (present test in FR-121). */
export interface CountryRecord {
  adm0_a3: string;
  name?: unknown;
  name_es?: unknown;
}

/** FR-112 grouping table (FR-113). `color` and `name` of a territory stay `unknown` on purpose. */
export interface GroupingTable {
  countries: { country: string; color?: string }[];
  territories: {
    key: string;
    country?: string;
    provinces: string[];
    name?: unknown;
    color?: unknown;
  }[];
  excluded: string[];
}

/** FR-112 sea zone seed. */
export interface SeaSeed {
  name: string;
  lon: number;
  lat: number;
}

/** FR-699: the builder's projections: Lambert azimuthal equal-area (FR-114, the default) or Robinson (FR-697). */
export type BuildProjection = 'laea' | 'robinson';

/**
 * FR-112 build parameters: side W, margin, minimum piece size S, FR-699 the optional projection and FR-705 the
 * optional minimum footprint of a land unit, in pixels. The image is W x W, except with `robinson` (FR-706): W x H.
 */
export interface BuildParams {
  width: number;
  margin: number;
  minPieceSize: number;
  projection?: BuildProjection;
  minFootprint?: number;
}

/** Spec 050 FR-909: optional flag mapping (faction key -> flag key) and the PNG bytes of every referenced flag key. */
export interface BuildFlagInput {
  readonly mapping: Readonly<Record<string, string>>;
  readonly sources: readonly FlagSource[];
}

/** FR-112: exactly these inputs fully determine the output; no seed, round or match state. */
export interface BuildInputs {
  provinces: SourceFeature[];
  countries: CountryRecord[];
  otherLand: SourceFeature[];
  grouping: GroupingTable;
  seeds: SeaSeed[];
  meta: { version: string };
  params: BuildParams;
  /** Spec 050: absent or empty means a flagless build (three files, byte-identical to before). */
  flags?: BuildFlagInput;
}

/** FR-112: a malformed input; `reason` is English text naming the input and the problem. */
export type InputError = { kind: 'invalid-input'; reason: string };

/** FR-113: grouping table problems, kinds in table order. */
export type GroupingError =
  | { kind: 'duplicate-country' | 'unknown-country' | 'empty-country'; country: string }
  | {
      kind:
        | 'duplicate-territory-key'
        | 'invalid-territory-country'
        | 'territory-color'
        | 'empty-territory'
        | 'missing-territory-name';
      territory: string;
    }
  | { kind: 'unknown-province' | 'duplicate-province-assignment' | 'unassigned-province'; province: string }
  | { kind: 'province-country-mismatch'; province: string; territory: string };

/** FR-116: sea seed problems, kinds in the order of the spec; `seed` is the 0-based position in the list. */
export type SeedError =
  | { kind: 'no-sea-seeds' }
  | { kind: 'seed-outside-frame' | 'seed-not-water'; seed: number; name: string }
  | { kind: 'duplicate-seed-pixel'; seeds: number[]; x: number; y: number };

/** FR-116: the pixel in which a seed point lies. */
export interface SeedPixel {
  x: number;
  y: number;
}

/** FR-119, FR-120: a faction, one per selected country. */
export interface NumberedFaction {
  id: number;
  country: string;
  color?: string;
}

/** FR-120: a land territory with its map id and owner. `name` is the table value, when the table has one. */
export interface NumberedLand {
  id: number;
  key: string;
  country: string;
  owner: number;
  provinces: string[];
  name?: unknown;
}

/** FR-120: a sea zone (no owner); `seed` is the 0-based position in the seed list. */
export interface NumberedSea {
  id: number;
  seed: number;
  name: string;
}

/** FR-120: factions, land territories and sea zones in map order. */
export interface NumberedPlan {
  factions: NumberedFaction[];
  land: NumberedLand[];
  sea: NumberedSea[];
}

/** FR-121: presentation entries; `name` is absent when no name is present (the self-check then fails). */
export interface BuiltPresentation {
  factions: { id: number; name?: string; shortName?: string; nameEn?: string; shortNameEn?: string; color?: string; flag?: number }[];
  territories: { id: number; name?: string; nameEn?: string }[];
  /** Spec 050 FR-901: present only when the build packed a flag atlas. */
  flags?: FlagsDescriptor;
  /** Spec 052 FR-987: the data source the web importer was given; the build never sets it. */
  source?: MapSourceId;
}

/** FR-123: the three package artifacts, in the order they are written; spec 050 adds the optional flag atlas last. */
export type Artifact = 'map' | 'presentation' | 'image';
export type PackageArtifact = Artifact | 'flags';
/** The bytes the package writers take: the three core files and, for a flagged map, `flags.png`. */
export type BuildFiles = Record<Artifact, Uint8Array> & { readonly flags?: Uint8Array };

/** An entry of the map as the preview needs it: a land territory with its faction, or a sea zone. */
export type PreviewEntry = { id: number; kind: 'land'; owner: number } | { id: number; kind: 'sea' };

/**
 * FR-126: everything the preview needs. `pixels` may still hold the water sentinel (a failed build
 * previews the last assignment it computed); `factions` are in faction order with their preferred
 * colours; `entries` are in map order.
 */
export interface PreviewSource {
  width: number;
  /** Image height when it differs from the width (rectangular cropped maps); absent means width. */
  height?: number;
  pixels: Uint32Array;
  factions: { id: number; color?: string }[];
  entries: PreviewEntry[];
}

/** Every error a build can report (FR-112, FR-113, FR-116, FR-117, FR-122, FR-105). */
export type BuildError =
  | InputError
  | GroupingError
  | SeedError
  | { kind: 'vanished-entry'; territory: number }
  | ValidationError
  | PresentationError
  | IdImageError
  | { kind: 'png-round-trip-mismatch' }
  | PngError;

/**
 * FR-112, FR-122: the result of the in-memory build. A failure carries a preview only when it
 * happened after rasterization (FR-123).
 */
export type BuildOutcome =
  | {
      ok: true;
      map: MapData;
      presentation: PresentationData;
      pixels: Uint32Array;
      width: number;
      /** FR-706: the image height (W for every build but a Robinson one). */
      height: number;
      files: BuildFiles;
      report: string;
      preview: PreviewSource;
    }
  | { ok: false; errors: BuildError[]; preview?: PreviewSource };
