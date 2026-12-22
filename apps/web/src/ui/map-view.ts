// The drawing shell both scenes share (spec 008 H5; FR-132, FR-135, FR-141, FR-145 to FR-158, FR-167 to FR-194): the
// renderer, the faction and territory labels, the front colouring of a round step, the playback frames, the camera and
// the resize. It takes owner tables and step data, never a seed, a round count or the sim, and it reads no clock: the
// caller hands in the reading of each request and the frame loop supplies the frames. Behaviour is the one `ui/main.ts`
// had before the extraction; the debug scene and the live scene differ only in where their rounds come from.
// It also plays the reveal tours of spec 009 (dim, labels, marker, camera, hand-over to the round step): the decisions are
// the pure `core/tour-session.ts`; this file applies what the session answers and calls no layout function while a tour paints.
import type { FactionId, MapData, PresentationData, Rgb, TerritoryId } from '@mbrg/shared';
import { initialCamera, isDefaultCamera, resizeCamera, withInset } from '../core/camera';
import type { Camera, Inset, Viewport } from '../core/camera';
import { insetAt } from '../core/inset';
import { detailFactor } from '../core/detail-scale';
import { factionColorList, buildEntryIndex, factionIndexOf, ownerTable } from '../core/entries';
import type { EntryIndex } from '../core/entries';
import { frontField } from '../core/front';
import type { FrontField } from '../core/front';
import { buildIslandClusters, resolveIslandMarkers } from '../core/island-markers';
import { applyLabelContext, captureLabelStrength, captureTerritoryScope, captureVisibilityScope } from '../core/label-context';
import type { AnyLabelDraw, RoundLabels, StepLabels } from '../core/label-frame';
import { labelTexts } from '../core/label-input';
import type { Counts } from '../core/label-counts';
import { LABEL_PARAMS } from '../core/label-params';
import { CENTRE_PARAMS } from '../core/centre-params';
import type { FactionBoxes } from '../core/label-layout';
import {
  READABLE_PARAMS,
  allCandidateTexts,
  factionBoxesOf,
  layoutScopeOf,
  placeReadableFactions,
  placeReadableTerritories,
  readableCounts,
  readableRoundLabels,
  resolveFrameLabels,
  stepReadableLabels,
  upgradeTourDraws,
} from '../core/label-readable';
import type { ReadableDraw, ReadableFactionTiers } from '../core/label-readable';
import { completeRunning, frame, motionChanged, request, startPlayback } from '../core/playback';
import type { PlaybackState, RequestOutcome } from '../core/playback';
import { buildPieceIndex, mainPieces } from '../core/regions';
import type { PieceIndex } from '../core/regions';
import type { StepData } from '../core/step';
import { SHAPE_PARAMS } from '../core/shape-params';
import { THEME, mapThemeFor } from '../core/theme';
import { ease, framingBoxOf } from '../core/tour-camera';
import type { Box } from '../core/tour-camera';
import { frontBoxOf, REVEAL_EASE_MS } from '../core/reveal-camera';
import { tourLabelDraws } from '../core/tour-frame';
import type { TourFrame } from '../core/tour-frame';
import {
  beginSession,
  completeSession,
  freezeSession,
  frozenStart,
  motionChangedSession,
  paintSession,
  planTours,
  sameStatus,
  takeCamera,
} from '../core/tour-session';
import type { SessionPaint, SessionView, TourRequest, TourSession, TourStatus } from '../core/tour-session';
import { attachLabelLayer } from '../render/labels-layer';
import type { TourOverlay } from '../render/labels-layer';
import { fontEpoch } from './map-font';
import { createMapScene } from '../render/map-scene';
import { attachRenderer } from '../render/renderer';
import { createFrameLoop } from './frame-loop';
import { watchMotion } from './motion';
import { measureAspects } from './text-metrics';

/** Everything the drawing needs of one round: its owner table, faction label layout and label draw data. */
interface RoundView {
  table: Uint16Array;
  layout: { readable: ReadableFactionTiers; boxes: FactionBoxes };
  labels: RoundLabels;
  draws: ReadableDraw[];
  counts: { faction: Counts; territory: Counts };
}

/** The two rounds of a step with the front distances and the label inputs of both (FR-179 to FR-181, FR-188). */
interface StepView {
  earlier: RoundView;
  later: RoundView;
  labels: StepLabels;
  field: FrontField;
}

/** A round (and the step that leads to it) ready to be shown by `commit`. */
export interface PreparedRound {
  readonly round: RoundView;
  readonly step: StepView | undefined;
}

/**
 * The round step that follows an absorber tour (FR-345): the owners and step data of round k are held, never drawn, until the
 * tour's end frame; the round-k views are computed on the tour's second frame (NFR-58).
 */
export interface TourThen {
  readonly target: number;
  readonly owners: ReadonlyMap<TerritoryId, FactionId>;
  readonly data: StepData;
}

export interface MapViewInput {
  canvas: HTMLCanvasElement;
  labelCanvas: HTMLCanvasElement;
  map: MapData;
  presentation: PresentationData;
  width: number;
  height: number;
  values: ArrayLike<number>;
  colors: ReadonlyMap<FactionId, Rgb>;
  viewport: Viewport;
  /** The round on display at load; `frozen` holds a step stopped at a forward progress (FR-191). */
  start: {
    round: number;
    owners: ReadonlyMap<TerritoryId, FactionId>;
    frozen?: { data: StepData; progress: number };
    camera?: Camera;
    /** Spec 038 / 039: the first camera, from the entry index and piece index the view builds; `camera` wins. */
    cameraFor?: (index: EntryIndex, pieces: PieceIndex) => Camera;
    /** Spec 038: a capture lights these factions and dims the rest of the whole round (as the reveal tours end); none is the plain drawing. */
    marks?: { lit: readonly number[]; dim: number };
    /** Spec 040: the camera never changes (a capture), so the label layout covers only what it can draw. */
    layoutForCamera?: boolean;
    /** Spec 041: a capture draws faction names only (no conquered-territory label, no dimmed label); the regular viewer never sets it. */
    factionLabelsOnly?: boolean;
    /** Spec 042: a round capture outlines these territories (the land annexed in the round). */
    annexedIds?: readonly TerritoryId[];
    /** Spec 042: a round capture pins the absorber's name and draws every other name quiet (40 %) or not at all, never half-faded. */
    quietNames?: boolean;
  };
  /** Called after every frame the loop draws (the debug scene measures frame times here). */
  onFrame?: (nowMs: number) => void;
  /** Called after the window was resized and the camera adjusted (the debug scene rewrites its address here). */
  onResize?: () => void;
  /** Called when the tour on screen changes: it started, its result shows, it ended, the next tour began, the run ended. */
  onTour?: (status: TourStatus) => void;
}

export interface MapView {
  readonly index: EntryIndex;
  readonly owners: ReadonlyMap<FactionId, number>;
  camera(): Camera;
  viewport(): Viewport;
  /**
   * FR-443: the margins of the canvas the HUD covers (the phone's top bar and dock). The camera works on the area between them; a
   * change glides over INSET_MS (a camera at the default view follows it) instead of jumping.
   */
  setInset(next: Inset): void;
  /** Changes the camera and asks for a frame. */
  setCamera(next: Camera): void;
  /** What a change to round `target` needs; nothing is changed until `commit` (FR-176 to FR-178, FR-183). */
  request(target: number, nowMs: number): RequestOutcome;
  /** The views of a round (and of the step to it when `data` is given); `forward` tells the direction of the step. */
  prepare(owners: ReadonlyMap<TerritoryId, FactionId>, data: StepData | undefined, forward: boolean): PreparedRound;
  /** Shows what `prepare` made and draws the first frame at once; a running step continues frame by frame. */
  commit(outcome: RequestOutcome, prepared: PreparedRound, startedMs: number): void;
  /** The label counts of the displayed round (FR-214). */
  counts(): { faction: Counts; territory: Counts };
  /** Draws one frame at clock reading `nowMs`; true while a step or a tour is running. */
  paint(nowMs: number): boolean;
  /**
   * Plays the tours asked for from the handling reading (t = 0, D11), drawn over the held view of the displayed round; `then` is
   * the round step that follows the last one. False, with nothing changed, when no tour plays (reduced motion, a short budget).
   * A running tour is completed first, then a running round step (FR-339, FR-340).
   */
  beginTour(requests: readonly TourRequest[], handlingMs: number, then?: TourThen): boolean;
  /** Draws one tour of the held view frozen at elapsed time `t`, with no clock; `taken` when an address camera counts as the user's. */
  freezeTour(request: TourRequest, t: number, taken: boolean): boolean;
  /** Completes the running tour at once (skip, request, halt, FR-339); with no tour running it does nothing at all. */
  completeTour(nowMs: number): void;
  /** The user's camera (pan, zoom, reset): changes the camera and takes it from a running tour (FR-333). */
  userCamera(next: Camera): void;
  /** Spec 031: bounding box of the current or most recent forward annexation front in map units, or undefined. */
  frontBox(): Box | undefined;
  /** Spec 031: smoothly eases the camera to the composed reveal target (instant under reduced motion; cancelled by userCamera). */
  revealCamera(target: Camera, durationMs?: number): void;
  /** Outlines the faction with this view index in gilt, or none (spec 013): the player's choice. */
  setPick(faction: number | undefined): void;
  /** The tour frame of the last drawing, or undefined when it was not a tour frame (the debug panel shows its digest). */
  tourFrame(): TourFrame | undefined;
  /** Label layouts computed since the last tour began (0 for a victim tour, 1 for an absorber tour: the round-k layout). */
  tourLayouts(): number;
}

export function createMapView(input: MapViewInput): MapView {
  const { canvas, labelCanvas, map, presentation, width, height, values, start } = input;
  const image = { w: width, h: height };
  let viewport: Viewport = input.viewport;
  const index = buildEntryIndex(map, width, height, values);
  const colorList = factionColorList(map, input.colors);
  const mapScene = createMapScene(index, colorList, mapThemeFor(THEME, index.fills));
  const owners = factionIndexOf(map);
  const annexed: ReadonlySet<number> | undefined =
    start.annexedIds === undefined ? undefined : new Set(start.annexedIds.flatMap((id) => index.indexOf.get(id) ?? []));
  mapScene.setMarked(annexed);
  const renderer = attachRenderer(canvas, mapScene);
  const labelLayer = attachLabelLayer(labelCanvas);

  // Labels: the piece index, island clusters and the territory tiers are computed once per page load (FR-171, NFR-32, spec 032, spec 039).
  const pieces = buildPieceIndex(index);
  const islandClusters = buildIslandClusters(pieces);
  const mainPieceOf = mainPieces(pieces);
  // Spec 040: a capture draws one fixed camera, so its layout covers only what that camera can draw.
  const first: Camera = start.camera ?? start.cameraFor?.(index, pieces) ?? initialCamera(image, viewport);
  const texts = labelTexts(map, presentation, owners);
  const factionsOnly = start.layoutForCamera === true && start.factionLabelsOnly === true && start.frozen === undefined;
  const firstDetail = detailFactor(image, viewport);
  const baseScope = start.layoutForCamera === true ? layoutScopeOf(pieces, first, viewport, firstDetail) : undefined;
  // Spec 044: a capture of faction names reads territory tiers only of land that keeps its faction's name (and needs no other aspects).
  const territoryScope = baseScope !== undefined && factionsOnly ? captureTerritoryScope(baseScope, ownerTable(index, start.owners, owners), texts) : baseScope;
  // Spec 047: skip territory layout below territory fade-in and skip factions/tiers whose area cap is below minPx / scale.
  const scope = territoryScope !== undefined && factionsOnly ? captureVisibilityScope(territoryScope, first.scale, firstDetail) : territoryScope;
  const aspectNames = factionsOnly ? [] : texts.territories.filter((t): t is string => t !== undefined);
  const aspectOf = measureAspects(allCandidateTexts([...texts.factions.values(), ...aspectNames]));
  const territoryTiers = placeReadableTerritories(pieces, texts.territories, aspectOf, LABEL_PARAMS, SHAPE_PARAMS, CENTRE_PARAMS, scope);
  const territoryReuse = { territories: territoryTiers, names: texts.territories, mainPieceOf };

  // Layouts computed while a tour is on screen (the debug panel shows it: 0 for a victim tour, 1 for an absorber tour).
  let counting = false;
  let tourLayouts = 0;
  const viewOf = (table: Uint16Array, previous?: RoundView): RoundView => {
    if (counting) tourLayouts++;
    const readable = placeReadableFactions(
      pieces,
      table,
      texts.factions,
      aspectOf,
      LABEL_PARAMS,
      SHAPE_PARAMS,
      CENTRE_PARAMS,
      previous?.layout.readable,
      territoryReuse,
      scope,
    );
    const boxes = factionBoxesOf(pieces, readable, texts.factions, aspectOf, LABEL_PARAMS);
    const { labels, draws } = readableRoundLabels(texts, table, readable, territoryTiers, aspectOf);
    return { table, layout: { readable, boxes }, labels, draws, counts: readableCounts(table, readable, territoryTiers) };
  };
  const stepOf = (earlier: RoundView, later: RoundView, data: StepData): StepView => {
    const transferred = new Set<number>();
    for (const id of data.transferred) {
      const entry = index.indexOf.get(id);
      if (entry !== undefined) transferred.add(entry);
    }
    const eliminated = owners.get(data.eliminated)!;
    const absorber = owners.get(data.absorber)!;
    return {
      earlier,
      later,
      labels: { earlier: earlier.labels, later: later.labels, eliminated, absorber, transferred },
      field: frontField(pieces, transferred, earlier.table, absorber),
    };
  };

  // The displayed round's view, and the step view while a step runs or a progress is frozen (released afterwards, FR-187).
  let current: RoundView;
  let stepView: StepView | undefined;
  if (start.frozen !== undefined) {
    const earlier = viewOf(ownerTable(index, start.frozen.data.earlier, owners));
    current = viewOf(ownerTable(index, start.owners, owners), earlier);
    stepView = stepOf(earlier, current, start.frozen.data);
  } else {
    current = viewOf(ownerTable(index, start.owners, owners));
  }
  let playback: PlaybackState = startPlayback(start.round, start.frozen?.progress);
  // Tours (spec 009): the session, the round step held for the end of an absorber tour, its views once made, the last status reported.
  let session: TourSession | undefined;
  let held: TourThen | undefined;
  let heldViews: PreparedRound | undefined;
  let reported: TourStatus | undefined;
  let motionPending = false;
  let lastFrame: TourFrame | undefined;
  const motion = watchMotion(() => {
    if (session !== undefined) {
      // A tour completes at the next frame, which brings the clock reading its step needs (FR-344).
      motionPending = true;
      loop.request();
    }
    const done = motionChanged(playback);
    if (!done.completed) return;
    playback = done.state;
    stepView = undefined;
    loop.request();
  });

  let camera: Camera = first;
  // FR-443: the margins now drawn, and a glide to new ones (`startedMs` is the reading of the first frame of the glide).
  let inset: Inset = { top: viewport.top ?? 0, bottom: viewport.bottom ?? 0 };
  let glide: { from: Inset; to: Inset; follow: boolean; startedMs: number | undefined } | undefined;
  // Spec 031: reveal camera composition glide and the most recent forward step's front bounds.
  let revealGlide: { from: Camera; to: Camera; durationMs: number; startedMs: number | undefined } | undefined;
  let lastFront: Box | undefined = stepView === undefined ? undefined : frontBoxOf(stepView.field);
  const dpr = (): number => window.devicePixelRatio || 1;

  // One drawing at clock reading `nowMs`: the playback says whole round or step at forward progress f.
  let shownTable: Uint16Array | undefined;
  let sizedFor = '';
  /** The framing box of each faction of the drawn round, from its label set (PD6). */
  const boxesOf = (factions: readonly number[]): ReadonlyMap<number, Box> => {
    const out = new Map<number, Box>();
    for (const f of factions) {
      const box = framingBoxOf(current.layout.boxes, current.table, [f]);
      if (box !== undefined) out.set(f, box);
    }
    return out;
  };
  const sessionView = (): SessionView => ({ area: viewport, image, current: camera });

  let activeTourDim: { readonly lit: readonly number[]; readonly dim: number } | undefined;

  const present = (drawn: readonly AnyLabelDraw[], overlay?: TourOverlay): void => {
    const ratio = dpr();
    const key = `${viewport.width}x${viewport.height}@${ratio}`;
    if (key !== sizedFor) {
      sizedFor = key;
      renderer.resize(viewport, ratio);
      labelLayer.resize(viewport, ratio);
    }
    const detail = detailFactor(image, viewport);
    const view = { camera, viewport, dpr: ratio, detail, fonts: fontEpoch() };
    mapScene.setView(view);
    // Spec 038: a capture holds its marks over the whole-round drawing (tour frames and steps never carry them).
    const activeDim = overlay !== undefined ? activeTourDim : start.marks;
    if (start.marks !== undefined && overlay === undefined) mapScene.setTour(start.marks);
    renderer.draw();
    const shown =
      overlay !== undefined
        ? upgradeTourDraws(drawn, current.draws, camera.scale, READABLE_PARAMS.minPx, current.labels, detail)
        : drawn;
    const islands = resolveIslandMarkers(islandClusters, shownTable ?? current.table, colorList, camera, viewport, activeDim);
    labelLayer.setIslands?.(islands);
    labelLayer.draw(shown, view, overlay);
  };

  const report = (status: TourStatus): void => {
    if (reported !== undefined && sameStatus(reported, status)) return;
    reported = status;
    input.onTour?.(status);
  };

  // What a tour frame draws: the held view of the displayed round (never round k), the dim, the label factors, the overlay, the camera.
  const applyTour = (out: SessionPaint): boolean => {
    session = out.session;
    if (out.session === undefined) counting = false;
    if (out.prepare && held !== undefined && heldViews === undefined) heldViews = self.prepare(held.owners, held.data, true);
    if (out.ended) reported = undefined;
    // The camera of this frame first: the end frame leaves it at the framing, and the step then starts from there (FR-348).
    if (out.frame.camera !== undefined) camera = out.frame.camera;
    if (out.ended && out.step !== undefined && held !== undefined) {
      // The end frame: the 005 step of round k starts at this frame's reading and the round-k views become the drawn ones.
      const pending = held;
      const prepared = heldViews ?? self.prepare(pending.owners, pending.data, true);
      held = undefined;
      heldViews = undefined;
      mapScene.setTour(undefined);
      self.commit(request(playback, pending.target, out.step.startMs, motion.reduced()), prepared, out.step.startMs);
      input.onTour?.(out.status);
      return playback.running !== undefined;
    }
    if (out.ended) held = undefined;
    if (shownTable !== current.table) mapScene.setOwners(current.table);
    shownTable = current.table;
    mapScene.setFront(undefined);
    activeTourDim = { lit: out.frame.lit, dim: out.frame.dim };
    mapScene.setTour({ lit: out.frame.lit, dim: out.frame.dim });
    const overlay: TourOverlay = {
      ...(out.frame.marker === undefined ? {} : { marker: out.frame.marker }),
      ...(out.frame.indicator === undefined ? {} : { indicator: out.frame.indicator }),
    };
    present(tourLabelDraws(current.labels, out.frame.lit, out.frame.factors.other), overlay);
    lastFrame = out.frame;
    if (out.ended) input.onTour?.(out.status);
    else report(out.status);
    return session !== undefined && session.run !== undefined;
  };

  /** One step of the glide of the margins at `nowMs`; true while it is still moving. */
  const stepInset = (nowMs: number): boolean => {
    if (glide === undefined) return false;
    glide.startedMs ??= nowMs;
    inset = insetAt(glide.from, glide.to, nowMs - glide.startedMs);
    viewport = withInset(viewport, inset);
    // A camera at the default view follows the new visible area; any other keeps what it shows (a tour computes its own each frame).
    if (glide.follow && session === undefined) camera = initialCamera(image, viewport);
    else camera = resizeCamera(camera, image, viewport);
    if (inset.top === glide.to.top && inset.bottom === glide.to.bottom) {
      glide = undefined;
      return false;
    }
    return true;
  };

  const paint = (nowMs: number): boolean => {
    if (session !== undefined) {
      const v = sessionView();
      const done = motionPending ? motionChangedSession(session, nowMs, v) : undefined;
      motionPending = false;
      return applyTour(done ?? paintSession(session, nowMs, v));
    }
    const out = frame(playback, nowMs, LABEL_PARAMS.durationMs);
    playback = out.state;
    if (out.finished) stepView = undefined;
    let drawn: readonly AnyLabelDraw[];
    const shown = out.drawing;
    const detail = detailFactor(image, viewport);
    if (shown.shape === 'step' && stepView !== undefined) {
      if (shownTable !== stepView.later.table) mapScene.setOwners(stepView.later.table);
      shownTable = stepView.later.table;
      mapScene.setFront({ before: stepView.earlier.table, field: stepView.field, forward: shown.forward });
      const stepDrawn = stepReadableLabels(
        stepView.earlier.layout.readable,
        stepView.later.layout.readable,
        territoryTiers,
        stepView.later.table,
        { eliminated: stepView.labels.eliminated, absorber: stepView.labels.absorber },
        aspectOf,
        camera.scale,
        shown.forward,
        READABLE_PARAMS.minPx,
        detail,
      );
      drawn = applyLabelContext(stepDrawn, {
        table: shown.forward < 0.5 ? stepView.earlier.table : stepView.later.table,
        texts,
        scale: camera.scale,
        detail,
      });
    } else {
      if (shownTable !== current.table) mapScene.setOwners(current.table);
      shownTable = current.table;
      mapScene.setFront(undefined);
      const contextual = applyLabelContext(current.draws, {
        table: current.table,
        texts,
        scale: camera.scale,
        detail,
        ...(start.factionLabelsOnly === true
          ? { capture: { lit: new Set(start.marks?.lit ?? []), ...(start.quietNames === true ? { pinAlways: true } : {}) } }
          : {}),
      });
      drawn = resolveFrameLabels(contextual, camera, viewport, READABLE_PARAMS, detail);
      if (start.quietNames === true) drawn = captureLabelStrength(drawn, camera.scale, detail);
    }
    mapScene.setTour(undefined);
    lastFrame = undefined;
    present(drawn);
    return playback.running !== undefined;
  };

  /** One step of the reveal camera glide at `nowMs`; true while still easing. */
  const stepReveal = (nowMs: number): boolean => {
    if (revealGlide === undefined) return false;
    if (motion.reduced() || revealGlide.durationMs <= 0) {
      camera = revealGlide.to;
      revealGlide = undefined;
      return false;
    }
    revealGlide.startedMs ??= nowMs;
    const elapsed = nowMs - revealGlide.startedMs;
    camera = ease(revealGlide.from, revealGlide.to, revealGlide.durationMs, elapsed);
    if (elapsed >= revealGlide.durationMs) {
      revealGlide = undefined;
      return false;
    }
    return true;
  };

  // Frames from the loop: camera changes and the frames of a running step.
  const loop = createFrameLoop((t) => {
    const gliding = stepInset(t);
    const revealingCam = stepReveal(t);
    const more = paint(t);
    input.onFrame?.(t);
    return more || gliding || revealingCam;
  });

  window.addEventListener('resize', () => {
    viewport = withInset({ width: canvas.clientWidth, height: canvas.clientHeight }, inset);
    camera = resizeCamera(camera, image, viewport);
    revealGlide = undefined;
    input.onResize?.();
    loop.request();
  });

  const self: MapView = {
    index,
    owners,
    camera: () => camera,
    viewport: () => viewport,
    setInset: (next) => {
      const to = glide?.to ?? inset;
      if (next.top === to.top && next.bottom === to.bottom) return;
      if (motion.reduced()) {
        glide = undefined;
        const follow = session === undefined && isDefaultCamera(camera, image, viewport);
        inset = next;
        viewport = withInset(viewport, inset);
        camera = follow ? initialCamera(image, viewport) : resizeCamera(camera, image, viewport);
      } else {
        glide = { from: inset, to: next, follow: (glide?.follow ?? false) || (session === undefined && isDefaultCamera(camera, image, viewport)), startedMs: undefined };
      }
      loop.request();
    },
    setCamera: (next) => {
      revealGlide = undefined;
      camera = next;
      loop.request();
    },
    request: (target, nowMs) => request(playback, target, nowMs, motion.reduced()),
    prepare: (ownersAt, data, forward) => {
      const round = viewOf(ownerTable(index, ownersAt, owners), current);
      const step = data === undefined ? undefined : forward ? stepOf(current, round, data) : stepOf(round, current, data);
      return { round, step };
    },
    commit: (outcome, prepared, startedMs) => {
      playback = outcome.state;
      current = prepared.round;
      stepView = prepared.step;
      lastFront = prepared.step === undefined ? undefined : frontBoxOf(prepared.step.field);
      if (prepared.step === undefined) revealGlide = undefined;
      // A round change leaves a frozen tour (A6); a running one was completed by the caller.
      if (session !== undefined && session.run === undefined) {
        session = undefined;
        counting = false;
      }
      paint(startedMs);
      if (playback.running !== undefined) loop.request();
    },
    counts: () => current.counts,
    paint,
    beginTour: (requests, handlingMs, then) => {
      const plan = planTours(requests, motion.reduced(), boxesOf);
      if (plan.tours.length === 0) return false;
      revealGlide = undefined;
      // A running tour completes first, then a running round step (FR-339, FR-340); both end before the first tour frame.
      const prior = completeSession(session, handlingMs, sessionView());
      if (prior !== undefined) applyTour(prior);
      const stepDone = completeRunning(playback);
      if (stepDone.completed) {
        playback = stepDone.state;
        stepView = undefined;
      }
      held = then;
      heldViews = undefined;
      reported = undefined;
      motionPending = false;
      counting = true;
      tourLayouts = 0;
      session = beginSession(plan, handlingMs, { camera }, then !== undefined);
      paint(handlingMs);
      loop.request();
      return true;
    },
    freezeTour: (request, t, taken) => {
      const plan = planTours([request], false, boxesOf);
      if (plan.tours.length === 0) return false;
      revealGlide = undefined;
      held = undefined;
      heldViews = undefined;
      reported = undefined;
      counting = true;
      tourLayouts = 0;
      session = freezeSession(plan.tours[0]!, false, t, frozenStart(request, boxesOf), taken);
      paint(0);
      return true;
    },
    completeTour: (nowMs) => {
      const out = completeSession(session, nowMs, sessionView());
      if (out === undefined) return;
      applyTour(out);
    },
    tourFrame: () => lastFrame,
    tourLayouts: () => tourLayouts,
    setPick: (faction) => {
      mapScene.setPick(faction);
      loop.request();
    },
    userCamera: (next) => {
      revealGlide = undefined;
      session = takeCamera(session);
      camera = next;
      loop.request();
    },
    frontBox: () => (stepView !== undefined ? frontBoxOf(stepView.field) : lastFront),
    revealCamera: (target, durationMs = REVEAL_EASE_MS) => {
      if (motion.reduced() || durationMs <= 0) {
        revealGlide = undefined;
        camera = target;
      } else {
        revealGlide = { from: camera, to: target, durationMs, startedMs: undefined };
      }
      loop.request();
    },
  };
  return self;
}
