export type {
  TerritoryId,
  FactionId,
  LandTerritory,
  SeaZone,
  MapEntry,
  EntryKind,
  MapData,
  Result,
} from './types';
export type { ValidationError, FieldLocation } from './errors';
export { VALIDATION_KIND_ORDER } from './errors';
export { isValidId, MAX_ID } from './ids';
export { validateMap } from './validate';

export { entryKind, isSeaZone } from './kinds';

export type {
  PresentationList,
  FactionPresentation,
  FlagFileName,
  FlagsDescriptor,
  TerritoryPresentation,
  PresentationData,
  Rgb,
  ContactPair,
  IdImage,
} from './package-types';
export type {
  PresentationLocation,
  PresentationError,
  InvalidImageError,
  IdImageError,
} from './package-errors';
export { PRESENTATION_KIND_ORDER, ID_IMAGE_KIND_ORDER } from './package-errors';
export { isValidName, isValidColor } from './names';
export { factionOrder } from './faction-order';
export type { Labelled, ShortNameProblem } from './presentation';
export { checkPresentation, shortNameLabels, shortNameProblems } from './presentation';
export type { NameLanguage, NamedEntry, DisplayNames, EnglishNameProblem } from './english-names';
export { namesIn, factionNamesIn, englishNameProblems, withoutBadEnglishNames, uniqueEnglishNames, withEnglishNames } from './english-names';
export { encodePixel, decodePixel } from './pixel-codec';
export { contactPairs } from './contact';
export { checkIdImage } from './id-image';
export type { FlagAtlasError } from './flag-atlas';
export { FLAG_ATLAS_MAX_BYTES, FLAG_FILE_NAMES, checkFlagAtlasHeader, isFlagsDescriptor } from './flag-atlas';

export type { InvalidPng, DecodedImage, DecodedRgba, Inflate, PngLimits, PngHeader } from './png';
export { readPngHeader, withinPngLimits, decodeIdPng, decodeRgbaPng } from './png';
export type { PackageError } from './package-check';
export { checkPackage } from './package-check';

export type {
  AttributionFlagLicence,
  FlagLicence,
  FlagOrigin,
  FlagProvenanceEntry,
  FlagProvenance,
  FlagLicenceRefusal,
  FlagProvenanceError,
  FlagAtlasFacts,
} from './flag-provenance';
export {
  ATTRIBUTION_FLAG_LICENCES,
  FLAG_LICENCES,
  FLAG_LICENCE_URLS,
  isAttributionFlagLicence,
  isFlagLicence,
} from './flag-provenance';
export {
  FLAG_CELL,
  FLAG_ORIGINS,
  FLAG_PROVENANCE_KINDS,
  forbiddenLicenceMarker,
  commonsFileTitle,
  checkCommonsLicence,
  flagCellBytes,
  checkFlagProvenance,
  flagErrorItems,
} from './flag-provenance';
export { isCatalogueFlag } from './flag-catalogue-digests';

export type { MapSourceId, MapSource } from './map-sources';
export { MAP_SOURCES, isMapSourceId, mapSourceIdOf } from './map-sources';
