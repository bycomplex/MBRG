// Spec 052 FR-956: the subpath `@mbrg/build-map/importer`, the browser-capable part of the importer. Only pure modules:
// nothing here reaches pngjs, shapefile or a Node built-in.
export { buildPackageAsync, encodeIdPng, encodePackage } from './async-package';
export { checkCuration, planCuration, type CurationPlan, type CurationStageError } from './check-curation';
export { CURATION_MAX_BYTES, parseCuration, usedProperties } from './curation';
export type { Curation, CropRect, Filter, GroupBy, Params, SeaEntry, FactionEntry, UnitEntry, InsetEntry } from './curation';
export { CURATION_KIND_ORDER } from './errors';
export { MAX_FACTIONS, type Faction, type Territory } from './grouping';
export { convertMap } from './import';
export type { ConvertInput, Converted, ImportDetails, ImportError, ImportFailure, ImportOutcome, ImportStage } from './import';
export { DRAFT_PARAMS, inspectSource, summariseSource, VALUE_TYPES, type PropertySummary, type SourceSummary } from './inspect';
export { ACCEPTED_CRS, readSource, readSources, SOURCE_CAPS, type SourceCaps, type SourceInput } from './read-source';
export { rotateContextBytes, rotatePolygons, wrapRotatedLon } from './rotate-context';
export { viewerLimits, type ViewerWarning } from './report';
export type { Extent } from './types';
export type { CurationError, ImportFeature, ReadSource, SourceError } from './types';
export type { Unit } from './units';
export type { BuildFiles, BuiltPresentation, PreviewSource } from '../core/types';
