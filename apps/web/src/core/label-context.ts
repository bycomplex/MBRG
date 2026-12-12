// Subordinate territory label opacity ramp and round-capture label focus (spec 039 FR-727, FR-728, NFR-192).
// Pure, deterministic, no DOM or clock. Does not touch the label placement/layout algorithm.
import { scaledFade } from './detail-scale';
import { labelAlpha } from './label-frame';
import type { AnyLabelDraw } from './label-frame';
import type { LabelTexts } from './label-input';
import { LABEL_PARAMS } from './label-params';
import type { LabelParams } from './label-params';
import { READABLE_PARAMS, minVisibleHeight } from './label-readable';
import type { LayoutScope, ReadableDraw, ReadableParams } from './label-readable';
import { smoothstep } from './lines';

export interface LabelContextParams {
  /** Base opacity factor for subordinate (conquered/sub-province) territory labels at province zoom (FR-727). */
  readonly subordinateMinAlpha: number;
  /** Scale (at detail = 1) where subordinate territory labels begin ramping toward 100% opacity (FR-727). */
  readonly closeDetailStart: number;
  /** Scale (at detail = 1) where subordinate territory labels reach 100% opacity (FR-727). */
  readonly closeDetailFull: number;
}

export const LABEL_CONTEXT_PARAMS: LabelContextParams = {
  subordinateMinAlpha: 0.45,
  closeDetailStart: 3.0,
  closeDetailFull: 4.5,
};

/**
 * True when land territory `entry` is subordinate to its owning faction: its territory name differs from
 * its owning faction's name (conquered former country or named sub-province inside an empire, FR-727).
 */
export function isSubordinateTerritory(entry: number, table: ArrayLike<number>, texts: LabelTexts): boolean {
  if (entry <= 0) return false;
  const owner = table[entry] ?? 0;
  if (owner <= 0) return false;
  const territoryName = texts.territories[entry];
  const factionName = texts.factions.get(owner);
  if (territoryName === undefined || factionName === undefined) return false;
  return territoryName !== factionName;
}

/**
 * Spec 044 FR-776: a capture draws faction names only, so the territory tiers it ever reads are those of the land that is NOT
 * subordinate in the captured round table (the same test `applyLabelContext` uses to drop a draw, and the only entries a single-piece
 * faction can reuse for its close-zoom tiers: that reuse needs the territory name to equal the faction name). `scope` is the camera
 * scope of spec 040; the result adds the predicate that leaves every other territory without tiers.
 */
export function captureTerritoryScope(scope: LayoutScope, table: ArrayLike<number>, texts: LabelTexts): LayoutScope {
  return { ...scope, territory: (entry) => (table[entry] ?? 0) > 0 && !isSubordinateTerritory(entry, table, texts) };
}

/**
 * Spec 047 FR-810..FR-812: narrows a capture `LayoutScope` by what is drawable at `scale`:
 * - When `scale <= fadeStart * detail`, territory labels have opacity 0, so territory layout is skipped completely.
 * - Sets `minHeight = minVisibleHeight(scale, minPx)` so far-zoom faction layout skips invisible factions and tiers.
 */
export function captureVisibilityScope(
  scope: LayoutScope,
  scale: number,
  detail = 1,
  labelParams: Pick<LabelParams, 'fadeStart'> = LABEL_PARAMS,
  readableParams: Pick<ReadableParams, 'minPx'> = READABLE_PARAMS,
): LayoutScope {
  const skipTerritories = scale <= labelParams.fadeStart * detail;
  const minHeight = minVisibleHeight(scale, readableParams.minPx);
  return {
    ...scope,
    ...(skipTerritories ? { territory: () => false } : {}),
    minHeight,
  };
}

/**
 * Opacity multiplier in [subordinateMinAlpha, 1] for a subordinate territory label at `scale` and screen `detail`
 * factor (FR-727): stays softened at province zoom and ramps smoothly to 100% only when zoomed in close.
 */
export function subordinateAlphaFactor(
  scale: number,
  detail = 1,
  params: LabelContextParams = LABEL_CONTEXT_PARAMS,
): number {
  const t = smoothstep(params.closeDetailStart * detail, params.closeDetailFull * detail, scale);
  return params.subordinateMinAlpha + (1 - params.subordinateMinAlpha) * t;
}

export interface LabelContextInput {
  readonly table: ArrayLike<number>;
  readonly texts: LabelTexts;
  readonly scale: number;
  readonly detail?: number;
  /**
   * Present in capture mode only (spec 041 FR-758, FR-759): `lit` holds the absorber of the round (empty for round 0 or when the
   * round has none). The regular viewer never sets it.
   */
  readonly capture?: {
    readonly lit: ReadonlySet<number>;
    /** Spec 042: pin the absorber's faction label at any zoom (a round capture always names who annexed). */
    readonly pinAlways?: boolean;
  };
  readonly fadeStart?: number;
}

/**
 * Applies the label context rules to resolved or round label draws:
 * - Viewer (spec 039 FR-727, FR-760): subordinate territories soften at province zoom and ramp to 100% at close zoom.
 * - Capture mode (spec 041 FR-758, FR-759): factions only. The labels of conquered (subordinate) territories are not drawn at all,
 *   no label is dimmed, the absorber's faction label is pinned visible at 100% even above `fadeStart`, and its homeland territory
 *   label is suppressed when pinned so the absorber name is never drawn twice.
 */
export function applyLabelContext(
  draws: readonly ReadableDraw[],
  ctx: LabelContextInput,
  params: LabelContextParams = LABEL_CONTEXT_PARAMS,
): ReadableDraw[] {
  const detail = ctx.detail ?? 1;
  const subFactor = subordinateAlphaFactor(ctx.scale, detail, params);
  const lit = ctx.capture?.lit;
  const fadeStart = (ctx.fadeStart ?? LABEL_PARAMS.fadeStart) * detail;
  const pinAbsorber = lit !== undefined && lit.size > 0 && (ctx.scale >= fadeStart || ctx.capture?.pinAlways === true);

  const out: ReadableDraw[] = [];
  for (const d of draws) {
    if (d.role === 'faction') {
      out.push(pinAbsorber && d.id !== undefined && lit.has(d.id) ? { ...d, pinned: true } : d);
      continue;
    }

    const entry = d.id;
    const subordinate = entry !== undefined && isSubordinateTerritory(entry, ctx.table, ctx.texts);

    if (lit !== undefined) {
      if (subordinate) continue;
      const owner = entry !== undefined && entry > 0 ? (ctx.table[entry] ?? 0) : 0;
      if (pinAbsorber && owner > 0 && lit.has(owner)) continue;
      out.push(d);
      continue;
    }

    out.push(subordinate ? { ...d, factor: d.factor * subFactor } : d);
  }
  return out;
}

/** Spec 042: the strength of every name that is not about the round in a capture, and the share of its normal opacity below which it is left out. */
export const CAPTURE_QUIET_ALPHA = 0.4;
export const CAPTURE_SHOWN_FROM = 0.5;

/**
 * Spec 042 FR (capture labels): a capture is one fixed picture, so a name is either there or not, never half-faded by the zoom. A name the
 * viewer would draw at half its opacity or more is drawn at `quiet` strength; a name the viewer would draw fainter is left out; the names
 * of the round (pinned: the absorber, the annexed land) are drawn at full strength.
 */
export function captureLabelStrength(
  drawn: readonly AnyLabelDraw[],
  scale: number,
  detail = 1,
  quiet: number = CAPTURE_QUIET_ALPHA,
  params: { fadeStart: number; fadeFull: number } = LABEL_PARAMS,
): ReadableDraw[] {
  const fade = scaledFade(params, detail);
  const out: ReadableDraw[] = [];
  for (const d of drawn) {
    const pinned = (d as { pinned?: true }).pinned === true;
    const alpha = labelAlpha(d, scale, fade);
    if (alpha < CAPTURE_SHOWN_FROM) continue;
    out.push(pinned ? ({ ...d, factor: 1 } as ReadableDraw) : ({ ...d, pinned: true, factor: quiet } as ReadableDraw));
  }
  return out;
}
