// Spec 052 FR-962, FR-966: plain-Spanish error and notice mapping for every error kind of the importer,
// browser-prepare step, package check, worker session, and server upload protocol.
// Plain explanation and fix come first; technical details go at the end.
import { FLAG_ATLAS_MAX_BYTES } from '@mbrg/shared';
import type { ViewerWarning } from '@mbrg/build-map/importer';
import { formatBytes } from './import-form-model';
import type { JobFailure, JobStage } from './import-messages';
import { STRINGS, fillTemplate } from './strings';

export interface ImportErrorItem {
  readonly title: string;
  readonly detail: string;
}

export interface StageInfo {
  readonly stage: JobStage;
  readonly pct: number;
  readonly label: string;
}

/** The stages of a job with their labels in the active language (read lazily). */
export const stageProgress = (): readonly StageInfo[] => [
  { stage: 'reading', pct: 10, label: STRINGS.convStageReading },
  { stage: 'sources', pct: 24, label: STRINGS.convStageSources },
  { stage: 'curation', pct: 38, label: STRINGS.convStageCuration },
  { stage: 'projection', pct: 54, label: STRINGS.convStageProjection },
  { stage: 'pixels', pct: 76, label: STRINGS.convStagePixels },
  { stage: 'self-check', pct: 88, label: STRINGS.convStageSelfCheck },
  { stage: 'encoding', pct: 96, label: STRINGS.convStageEncoding },
];

export function stageInfoOf(stage: JobStage): StageInfo {
  const stages = stageProgress();
  return stages.find((s) => s.stage === stage) ?? stages[0]!;
}

function technicalText(kind: string, data?: Readonly<Record<string, unknown>>): string {
  if (data === undefined) return kind;
  const parts: string[] = [];
  for (const key of ['path', 'unit', 'territory', 'faction', 'property', 'crs', 'type', 'reason', 'cap', 'field', 'sea']) {
    const v = data[key];
    if (v !== undefined && v !== '') parts.push(`${key}: ${String(v)}`);
  }
  return parts.length > 0 ? `${kind} (${parts.join(', ')})` : kind;
}

/**
 * FR-962: maps any error kind from the importer, browser-prepare, package check, upload frame, or server protocol
 * into a plain-Spanish `{ title, detail }` item. Never returns an empty string or raw unfilled template.
 */
export function importErrorItem(kind: string, data?: Readonly<Record<string, unknown>>): ImportErrorItem {
  const tech = technicalText(kind, data);
  switch (kind) {
    // --- Source errors ---
    case 'coordinates-not-degrees':
    case 'projected-crs':
      return { title: STRINGS.impErrTitleCoords, detail: STRINGS.impErrDetailCoords };
    case 'unsupported-crs':
      return {
        title: STRINGS.impErrTitleCrs,
        detail: fillTemplate(STRINGS.impErrDetailCrs, { text: String(data?.crs ?? kind) }),
      };
    case 'unsupported-geometry':
      return {
        title: STRINGS.impErrTitleGeom,
        detail: fillTemplate(STRINGS.impErrDetailGeom, { text: String(data?.type ?? kind) }),
      };
    case 'invalid-source':
    case 'unknown-dbf-encoding':
    case 'invalid-dbf-text':
      return {
        title: STRINGS.impErrTitleSource,
        detail: fillTemplate(STRINGS.impErrDetailSource, { text: String(data?.reason ?? tech) }),
      };
    case 'source-too-large':
    case 'too-large':
      return {
        title: STRINGS.impErrTitleSourceLarge,
        detail: fillTemplate(STRINGS.impErrDetailSourceLarge, { text: String(data?.cap ?? tech) }),
      };

    // --- Curation & browser-prepare errors ---
    case 'invalid-curation':
    case 'invalid-input':
    case 'invalid-request':
      return {
        title: STRINGS.impErrTitleCuration,
        detail: fillTemplate(STRINGS.impErrDetailCuration, { text: String(data?.path ?? tech) }),
      };
    case 'missing-unit-key':
    case 'invalid-unit-key':
    case 'conflicting-unit-property':
    case 'duplicate-territory-key':
    case 'duplicate-province-assignment':
    case 'duplicate-country':
      return {
        title: STRINGS.impErrTitleUnitKey,
        detail: fillTemplate(STRINGS.impErrDetailUnitKey, { text: tech }),
      };
    case 'empty-selection':
      return { title: STRINGS.impErrTitleEmptySel, detail: STRINGS.impErrDetailEmptySel };
    case 'unknown-unit':
    case 'unknown-province':
    case 'unknown-country':
      return {
        title: STRINGS.impErrTitleUnknownUnit,
        detail: fillTemplate(STRINGS.impErrDetailUnknownUnit, { text: String(data?.unit ?? tech) }),
      };
    case 'invalid-name':
    case 'bad-map-name':
      return {
        title: STRINGS.impErrTitleBadName,
        detail: fillTemplate(STRINGS.impErrDetailBadName, { text: tech }),
      };
    case 'invalid-color':
    case 'territory-color':
      return {
        title: STRINGS.impErrTitleBadColor,
        detail: fillTemplate(STRINGS.impErrDetailBadColor, { text: tech }),
      };
    case 'duplicate-color':
      return {
        title: STRINGS.impErrTitleDupColor,
        detail: fillTemplate(STRINGS.impErrDetailDupColor, { value: String(data?.color ?? '#') }),
      };
    case 'duplicate-faction-name':
      return {
        title: STRINGS.impErrTitleDupFactionName,
        detail: fillTemplate(STRINGS.impErrDetailDupFactionName, { name: String(data?.name ?? '') }),
      };
    case 'duplicate-faction-key':
    case 'invalid-key':
      return {
        title: STRINGS.impErrTitleDupFactionKey,
        detail: fillTemplate(STRINGS.impErrDetailDupFactionKey, { text: tech }),
      };
    case 'sea-with-faction':
    case 'sea-owner':
      return {
        title: STRINGS.impErrTitleSeaFaction,
        detail: fillTemplate(STRINGS.impErrDetailSeaFaction, { text: tech }),
      };
    case 'missing-faction':
    case 'missing-owner':
    case 'invalid-owner':
    case 'unassigned-province':
      return {
        title: STRINGS.impErrTitleMissingFaction,
        detail: fillTemplate(STRINGS.impErrDetailMissingFaction, { text: tech }),
      };
    case 'split-territory-faction':
    case 'province-country-mismatch':
    case 'invalid-territory-country':
      return {
        title: STRINGS.impErrTitleSplitFaction,
        detail: fillTemplate(STRINGS.impErrDetailSplitFaction, { text: tech }),
      };
    case 'faction-without-territory':
    case 'empty-country':
    case 'empty-territory':
      return {
        title: STRINGS.impErrTitleEmptyFaction,
        detail: fillTemplate(STRINGS.impErrDetailEmptyFaction, { text: tech }),
      };
    case 'too-few-factions':
      return {
        title: STRINGS.impErrTitleTooFewFactions,
        detail: fillTemplate(STRINGS.impErrDetailTooFewFactions, { count: Number(data?.count ?? 0) }),
      };
    case 'too-many-factions':
      return {
        title: STRINGS.impErrTitleTooManyFactions,
        detail: fillTemplate(STRINGS.impErrDetailTooManyFactions, { limit: Number(data?.cap ?? 9999) }),
      };
    case 'missing-group-value':
    case 'mixed-territory-kind':
    case 'conflicting-group-name':
      return {
        title: STRINGS.impErrTitleGroup,
        detail: fillTemplate(STRINGS.impErrDetailGroup, { text: tech }),
      };
    case 'missing-territory-name':
    case 'missing-faction-name':
      return {
        title: STRINGS.impErrTitleMissingName,
        detail: fillTemplate(STRINGS.impErrDetailMissingName, { text: tech }),
      };

    // --- Projection, sea seeds, pixels, tiling ---
    case 'antimeridian-edge':
    case 'selection-too-wide':
    case 'empty-inset':
    case 'unit-in-two-insets':
    case 'inset-outside-image':
    case 'insets-overlap':
    case 'inset-hides-land':
      return {
        title: STRINGS.impErrTitleProjection,
        detail: fillTemplate(STRINGS.impErrDetailProjection, { text: tech }),
      };
    case 'no-sea-seeds':
    case 'seed-outside-frame':
    case 'seed-not-water':
    case 'duplicate-seed-pixel':
      return {
        title: STRINGS.impErrTitleSeaSeed,
        detail: fillTemplate(STRINGS.impErrDetailSeaSeed, { text: tech }),
      };
    case 'territory-below-min-size':
    case 'vanished-entry':
      return {
        title: typeof data?.name === 'string' && data.name !== '' ? fillTemplate(STRINGS.impErrTitleSmallPieceNamed, { name: data.name }) : STRINGS.impErrTitleSmallPiece,
        detail: fillTemplate(STRINGS.impErrDetailSmallPiece, { text: tech }),
      };
    case 'unreachable-exclave': {
      const names = Array.isArray(data?.names) ? data.names.filter((n) => typeof n === 'string' && n !== '') : [];
      return {
        title: names.length > 0 ? fillTemplate(STRINGS.impErrTitleExclaveNamed, { name: names.join(', ') }) : STRINGS.impErrTitleExclave,
        detail: fillTemplate(STRINGS.impErrDetailExclave, { text: tech }),
      };
    }
    case 'unknown-sea':
    case 'too-many-tiles':
    case 'tile-name-too-long':
      return {
        title: STRINGS.impErrTitleTiling,
        detail: fillTemplate(STRINGS.impErrDetailTiling, { text: tech }),
      };
    case 'disconnected-map':
      return { title: STRINGS.impErrTitleDisconnected, detail: STRINGS.impErrDetailDisconnected };

    // --- Flags ---
    case 'flag-too-large': {
      const bytes = typeof data?.bytes === 'number' ? data.bytes : 0;
      const cap = typeof data?.cap === 'number' ? data.cap : FLAG_ATLAS_MAX_BYTES;
      return {
        title: STRINGS.flagErrTooLargeTitle,
        detail: fillTemplate(STRINGS.flagErrTooLargeDetail, { size: formatBytes(bytes), limit: formatBytes(cap) }),
      };
    }
    case 'flag-bad-format':
      return { title: STRINGS.flagErrBadFormatTitle, detail: STRINGS.flagErrBadFormatDetail };
    case 'flag-svg-no-size':
      return { title: STRINGS.flagErrSvgNoSizeTitle, detail: STRINGS.flagErrSvgNoSizeDetail };
    case 'flag-decode-failed':
      return { title: STRINGS.flagErrDecodeTitle, detail: STRINGS.flagErrDecodeDetail };
    case 'flag-tainted-canvas':
      return { title: STRINGS.flagErrTaintedTitle, detail: STRINGS.flagErrTaintedDetail };
    case 'invalid-flag-cell':
      return { title: STRINGS.flagErrInvalidCellTitle, detail: STRINGS.flagErrInvalidCellDetail };
    case 'invalid-stripe-flag':
      return { title: STRINGS.flagErrStripeTitle, detail: STRINGS.flagErrStripeDetail };
    case 'empty-flag-atlas':
      return { title: STRINGS.flagErrAtlasEmptyTitle, detail: STRINGS.flagErrAtlasEmptyDetail };
    case 'flag-too-many': {
      const count = typeof data?.count === 'number' ? data.count : 0;
      return {
        title: STRINGS.flagErrAtlasTooManyTitle,
        detail: fillTemplate(STRINGS.flagErrAtlasTooManyDetail, { count }),
      };
    }
    case 'flag-atlas-too-large': {
      const bytes = typeof data?.bytes === 'number' ? data.bytes : 0;
      const cap = typeof data?.cap === 'number' ? data.cap : FLAG_ATLAS_MAX_BYTES;
      return {
        title: STRINGS.flagErrAtlasTooLargeTitle,
        detail: fillTemplate(STRINGS.flagErrAtlasTooLargeDetail, { size: formatBytes(bytes), limit: formatBytes(cap) }),
      };
    }
    case 'flag-atlas-encode-failed':
      return { title: STRINGS.flagErrAtlasEncodeTitle, detail: STRINGS.flagErrAtlasEncodeDetail };
    case 'commons-no-response':
      return { title: STRINGS.commonsErrNoResponseTitle, detail: STRINGS.commonsErrNoResponseDetail };
    case 'commons-rate-limited':
      return { title: STRINGS.commonsErrRateTitle, detail: STRINGS.commonsErrRateDetail };
    case 'commons-empty':
      return { title: STRINGS.commonsErrEmptyTitle, detail: STRINGS.commonsErrEmptyDetail };
    case 'commons-too-large':
      return { title: STRINGS.commonsErrTooLargeTitle, detail: STRINGS.commonsErrTooLargeDetail };
    case 'commons-unusable':
      return { title: STRINGS.commonsErrUnusableTitle, detail: STRINGS.commonsErrUnusableDetail };
    case 'own-flag-invalid-author':
      return { title: STRINGS.ownFlagInvalidAuthorTitle, detail: STRINGS.ownFlagInvalidAuthorDetail };
    case 'own-flag-invalid-url':
      return { title: STRINGS.ownFlagInvalidUrlTitle, detail: STRINGS.ownFlagInvalidUrlDetail };
    case 'own-flag-not-free':
      return { title: STRINGS.ownFlagNotFreeTitle, detail: STRINGS.ownFlagNotFreeDetail };
    case 'own-flag-commons-link':
      return { title: STRINGS.ownFlagCommonsLinkTitle, detail: STRINGS.ownFlagCommonsLinkDetail };
    case 'flags-not-supported':
    case 'flag-invalid-png':
    case 'invalid-flags':
    case 'invalid-flag':
    case 'flag-without-atlas':
      return {
        title: STRINGS.impErrTitleFlags,
        detail: fillTemplate(STRINGS.impErrDetailFlags, { text: tech }),
      };

    // --- Package & ID image validation ---
    case 'invalid-package':
    case 'map-validation':
    case 'invalid-map':
    case 'invalid-territories':
    case 'invalid-territory':
    case 'invalid-territory-id':
    case 'invalid-neighbors':
    case 'duplicate-territory-id':
    case 'invalid-kind':
    case 'unknown-field':
    case 'unknown-neighbor':
    case 'self-neighbor':
    case 'duplicate-neighbor':
    case 'asymmetric-adjacency':
    case 'invalid-presentation':
    case 'invalid-presentation-list':
    case 'invalid-presentation-entry':
    case 'invalid-presentation-id':
    case 'duplicate-presentation-id':
    case 'presentation-unknown-field':
    case 'invalid-source':
    case 'invalid-short-name':
    case 'duplicate-short-name':
    case 'invalid-english-name':
    case 'duplicate-english-name':
    case 'unknown-presentation-id':
    case 'missing-presentation':
    case 'invalid-image':
    case 'invalid-png':
    case 'png-round-trip-mismatch':
    case 'unknown-pixel-id':
    case 'missing-territory-pixels':
    case 'missing-adjacency':
    case 'extra-adjacency':
    case 'bad-magic':
    case 'bad-header-length':
    case 'bad-header':
    case 'unknown-file':
    case 'unsupported-file':
    case 'duplicate-file':
    case 'missing-file':
    case 'bad-file-size':
    case 'size-mismatch':
      return {
        title: STRINGS.impErrTitlePackage,
        detail: fillTemplate(STRINGS.impErrDetailPackage, { text: tech }),
      };

    // --- Server upload & account protocol errors ---
    case 'upload-quota':
      return { title: STRINGS.impErrTitleQuota, detail: STRINGS.impErrDetailQuota };
    case 'map-limit':
      return { title: STRINGS.impErrTitleMapLimit, detail: STRINGS.impErrDetailMapLimit };
    case 'account-storage-full':
      return { title: STRINGS.impErrTitleAccountStorage, detail: STRINGS.impErrDetailAccountStorage };
    case 'storage-full':
      return { title: STRINGS.impErrTitleStorageFull, detail: STRINGS.impErrDetailStorageFull };
    case 'upload-in-progress':
      return { title: STRINGS.impErrTitleUploadBusy, detail: STRINGS.impErrDetailUploadBusy };
    case 'validator-busy':
      return { title: STRINGS.impErrTitleValidatorBusy, detail: STRINGS.impErrDetailValidatorBusy };
    case 'validator-timeout':
      return { title: STRINGS.impErrTitleValidatorTimeout, detail: STRINGS.impErrDetailValidatorTimeout };
    case 'unauthorized':
    case 'forbidden':
    case 'forbidden-origin':
    case 'sign-in-disabled':
      return { title: STRINGS.impErrTitleAuth, detail: STRINGS.impErrDetailAuth };
    case 'rate-limited': {
      const wait = typeof data?.retryAfter === 'number' ? data.retryAfter : undefined;
      return {
        title: STRINGS.impErrTitleRateLimit,
        detail:
          wait !== undefined
            ? fillTemplate(STRINGS.impErrDetailRateLimitWait, { value: wait })
            : STRINGS.impErrDetailRateLimit,
      };
    }
    case 'network':
    case 'retry':
    case 'unavailable':
      return { title: STRINGS.impErrTitleNetwork, detail: STRINGS.impErrDetailNetwork };
    case 'unknown-map':
    case 'unknown-match':
    case 'unknown-path':
    case 'method-not-allowed':
    case 'invalid-player-id':
    case 'request-id-reused':
    case 'invalid-timing':
    case 'too-many-matches':
    case 'joins-closed':
    case 'match-halted':
    case 'match-finished':
    case 'name-taken':
    case 'match-full':
    case 'match-started':
    case 'match-expired':
    case 'step-mismatch':
    case 'round-not-applied':
    case 'stale-cursor':
    case 'prediction-closed':
    case 'forced-absorber':
    case 'invalid-choice':
    case 'map-edit-pending':
    case 'fatal':
    default:
      return {
        title: STRINGS.impErrTitleUnknown,
        detail: fillTemplate(STRINGS.impErrDetailUnknown, { text: tech }),
      };
  }
}

/** Maps a browser worker JobFailure into plain-Spanish error items. */
export function jobFailureItems(failure: JobFailure): ImportErrorItem[] {
  switch (failure.problem) {
    case 'file-too-large':
      return [
        {
          title: STRINGS.impErrTitleFileLarge,
          detail: fillTemplate(STRINGS.impErrDetailFileLarge, {
            size: formatBytes(failure.bytes),
            limit: formatBytes(failure.cap),
          }),
        },
      ];
    case 'image-not-supported':
      return [{ title: STRINGS.impErrTitleImage, detail: STRINGS.impErrDetailImage }];
    case 'side-too-large':
      return [
        {
          title: STRINGS.impErrTitleSideLarge,
          detail: fillTemplate(STRINGS.impErrDetailSideLarge, { size: failure.side, limit: failure.cap }),
        },
      ];
    case 'import':
      return failure.errors.map((e) => importErrorItem(e.kind, e as unknown as Record<string, unknown>));
    case 'cancelled':
      return [{ title: STRINGS.impErrTitleCancelled, detail: STRINGS.impErrDetailCancelled }];
    case 'worker-failed':
    case 'busy':
      return [{ title: STRINGS.impErrTitleWorker, detail: STRINGS.impErrDetailWorker }];
  }
}

/** Maps a server upload failure (`PlayNet.uploadOwnMap` / `uploadOwnMapVersion`) into plain-Spanish items. */
export function uploadFailureItems(
  outcome: string,
  items?: readonly string[],
  retryAfter?: number,
): ImportErrorItem[] {
  if ((outcome === 'invalid-package' || outcome === 'map-validation') && items !== undefined && items.length > 0) {
    return items.map((item) => importErrorItem(item));
  }
  return [importErrorItem(outcome, retryAfter === undefined ? undefined : { retryAfter })];
}

/** FR-962: maps a viewer-limit notice to plain Spanish before upload. */
export function viewerWarningText(warning: ViewerWarning): string {
  switch (warning.kind) {
    case 'textureAbove2048':
      return fillTemplate(STRINGS.convNoticeTexture, { size: warning.size });
    case 'entriesAbove65535':
      return fillTemplate(STRINGS.convNoticeEntries, { count: warning.entries });
    case 'factionsAbove65535':
      return fillTemplate(STRINGS.convNoticeFactions, { count: warning.factions });
    case 'paletteExhaustedFaction':
      return fillTemplate(STRINGS.convNoticePalette, { faction: warning.faction });
  }
}
