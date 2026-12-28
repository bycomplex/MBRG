import type { MapSourceId } from './map-sources';
import type { FactionId, TerritoryId } from './types';

/** FR-92: the two lists of the presentation data. */
export type PresentationList = 'factions' | 'territories';

/** FR-85 */
export interface FactionPresentation {
  id: FactionId;
  name: string;
  /**
   * Spec 052 FR-989: a shorter name drawn on the map instead of `name`; everything else keeps `name`. Read it with
   * `shortNameLabels` (a package may carry a value that cannot be drawn).
   */
  shortName?: string;
  /** Optional English name; read it with `namesIn` or `factionNamesIn` (a package may carry a value that cannot be used). */
  nameEn?: string;
  /** Optional English short name, the English counterpart of `shortName`. */
  shortNameEn?: string;
  color?: string;
  /** Spec 050 FR-902: slot of the faction's flag in the flag atlas, `0 <= flag < flags.count`. */
  flag?: number;
}

/** FR-86 */
export interface TerritoryPresentation {
  id: TerritoryId;
  name: string;
  /** Optional English name; read it with `namesIn`. */
  nameEn?: string;
}

/** Spec 050 FR-901: the only two file names a flag atlas can have (never SVG). */
export type FlagFileName = 'flags.png' | 'flags.webp';

/** Spec 050 FR-901: the optional flag atlas of a package; cells are `width` x `height`, row-major, `columns` per row. */
export interface FlagsDescriptor {
  file: FlagFileName;
  width: number;
  height: number;
  columns: number;
  count: number;
  /** 64 lowercase hex characters: SHA-256 of the atlas file bytes (FR-904). */
  sha256: string;
}

/** FR-84 */
export interface PresentationData {
  factions: FactionPresentation[];
  territories: TerritoryPresentation[];
  /** Spec 050 FR-901: absent on a flagless map. */
  flags?: FlagsDescriptor;
  /** Spec 052 FR-987: where the map data comes from; read it with `mapSourceIdOf` (a package may carry an unknown value). */
  source?: MapSourceId;
}

/** FR-106: the three 8-bit channels of a pixel value. */
export type Rgb = [r: number, g: number, b: number];

/** FR-108: unordered pair of distinct non-zero values, stored with a < b. */
export type ContactPair = [a: number, b: number];

/** FR-109: decoded id image (Definitions: pixel values in row-major order). */
export interface IdImage {
  width: number;
  height: number;
  pixels: ArrayLike<number>;
}
