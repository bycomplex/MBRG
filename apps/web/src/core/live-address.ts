// The page address of the live viewer (FR-306, D31). Pure: the build kind, the applied round N, the image and the
// viewport are parameters. The live scene never reads, shows or writes anything that chooses a match's rounds.
import { isUserMapId } from '@mbrg/protocol';
import { clampCamera, type Camera, type ImageSize, type Viewport } from './camera';
import { readCaptureAddress } from './capture';
import type { CaptureRequest } from './capture';
import { STRINGS, fillTemplate } from './strings';

/** The reason the page shows one Spanish message and no scene (FR-306 (a), (c), (d); a malformed match id). */
export type SceneMessage = 'both' | 'need-match' | 'bad-match';

/** What the page address chooses (FR-306). */
export type SceneChoice =
  | { kind: 'debug' }
  /** `spectate` is present (true) only for a spectator link (`spectate=1`, FR-470). */
  | { kind: 'live'; matchId: string; spectate?: true }
  /** The start screen (spec 010 FR-366): no match and no seed in a production build, or the start parameter. */
  | { kind: 'start' }
  /** Dedicated match creation screen (spec 046 FR-795): `?create=1` or `?create`. */
  | { kind: 'create' }
  /** Browser map importer wizard (spec 052 FR-957): `?import=1` or `?import=<userMapId>` for re-import. */
  | { kind: 'import'; mapId?: string }
  /** Owner's private maps screen ("Mis mapas", spec 052 FR-975): `?maps=1` or `?maps`. */
  | { kind: 'maps' }
  /** Spec 038: the screenshot mode of the bot; `request` is absent when the address is not a valid capture address. */
  | { kind: 'capture'; request: CaptureRequest | undefined }
  | { kind: 'message'; error: SceneMessage };

/** A match id is 16 base64url characters (FR-236): anything else is refused before any request. */
const MATCH_ID = /^[A-Za-z0-9_-]{16}$/;

/**
 * Decides the scene from the query string. `dev` is true in development builds only (FR-306):
 * both parameters give an error in every build; a match id gives the live match, unless it is malformed or repeated
 * (a message, and no request is sent); otherwise the debug scene in development and a message in production.
 */
export function chooseScene(search: string, dev: boolean): SceneChoice {
  const params = new URLSearchParams(search);
  // Spec 038: the capture mode wins in every build; a malformed capture address has no request (the page signals an error).
  if (params.has('capture')) {
    const read = readCaptureAddress(search);
    return { kind: 'capture', request: read.ok ? read.request : undefined };
  }
  const matches = params.getAll('match');
  if (params.has('seed') && matches.length > 0) return { kind: 'message', error: 'both' };
  if (matches.length > 0) {
    const id = matches[0];
    if (matches.length !== 1 || id === undefined || !MATCH_ID.test(id)) return { kind: 'message', error: 'bad-match' };
    const spectate = params.getAll('spectate');
    return spectate.length === 1 && spectate[0] === '1' ? { kind: 'live', matchId: id, spectate: true } : { kind: 'live', matchId: id };
  }
  if (params.has('create') && !params.has('seed')) return { kind: 'create' };
  if (params.has('import') && !params.has('seed')) {
    const raw = params.get('import') ?? '';
    return isUserMapId(raw) ? { kind: 'import', mapId: raw } : { kind: 'import' };
  }
  if (params.has('maps') && !params.has('seed')) return { kind: 'maps' };
  if (params.has('start') && !params.has('seed')) return { kind: 'start' };
  if (params.has('seed')) return dev ? { kind: 'debug' } : { kind: 'message', error: 'need-match' };
  return { kind: 'start' };
}

export type LiveParam = 'round' | 'x' | 'y' | 'zoom';
export interface LiveProblem {
  param: LiveParam;
  /** The text as written (values joined by a comma when repeated). */
  text: string;
  reason: 'invalid' | 'out-of-range' | 'repeated';
}
export interface LiveAddress {
  /** The round to show: the one written when it is a whole number at most N, else N. Never above N (D31). */
  round: number;
  /** Present only when x, y and zoom are all present and valid (already clamped); else use the initial view. */
  camera: Camera | undefined;
  problems: LiveProblem[];
}

const DIGITS = /^[0-9]+$/;
const DECIMAL = /^[0-9]+(\.[0-9]+)?$/;

/** The values of one parameter: undefined when absent. */
function values(params: URLSearchParams, name: LiveParam): { text: string; repeated: boolean } | undefined {
  const all = params.getAll(name);
  return all.length === 0 ? undefined : { text: all.join(','), repeated: all.length > 1 };
}

function readDecimal(params: URLSearchParams, param: LiveParam, problems: LiveProblem[]): number | undefined {
  const v = values(params, param);
  if (v === undefined) return undefined;
  const value = Number(v.text);
  if (v.repeated || !DECIMAL.test(v.text) || !Number.isFinite(value)) {
    problems.push({ param, text: v.text, reason: v.repeated ? 'repeated' : 'invalid' });
    return undefined;
  }
  return value;
}

/**
 * Reads the round and the camera of a live address for a match with `applied` rounds (D31). A round above N shows N with a
 * problem; a round that is not a whole number, or is repeated, shows N with a problem; no round shows N. The camera is used
 * only when x, y and zoom are all present and valid, then clamped as in 004.
 */
export function readLiveAddress(search: string, applied: number, image: ImageSize, vp: Viewport): LiveAddress {
  const params = new URLSearchParams(search);
  const problems: LiveProblem[] = [];
  let round = applied;
  const written = values(params, 'round');
  if (written !== undefined) {
    if (written.repeated) problems.push({ param: 'round', text: written.text, reason: 'repeated' });
    else if (!DIGITS.test(written.text)) problems.push({ param: 'round', text: written.text, reason: 'invalid' });
    else if (Number(written.text) > applied) problems.push({ param: 'round', text: written.text, reason: 'out-of-range' });
    else round = Number(written.text);
  }
  const x = readDecimal(params, 'x', problems);
  const y = readDecimal(params, 'y', problems);
  const zoom = readDecimal(params, 'zoom', problems);
  const camera =
    x !== undefined && y !== undefined && zoom !== undefined ? clampCamera({ x, y, scale: zoom }, image, vp) : undefined;
  return { round, camera, problems };
}

/** The address text of a displayed live scene: the match id, the round and the camera (x, y with 1 decimal, zoom with 3). */
export function formatLiveAddress(matchId: string, round: number, cam: Camera, spectate = false): string {
  const base = `?match=${matchId}&round=${round}&x=${cam.x.toFixed(1)}&y=${cam.y.toFixed(1)}&zoom=${cam.scale.toFixed(3)}`;
  return spectate ? `${base}&spectate=1` : base;
}

/** The Spanish notice of a problem; `shown` is the round displayed instead (N). */
export function liveProblemMessage(p: LiveProblem, shown: number): string {
  const values = { param: p.param, text: p.text, round: shown };
  if (p.param !== 'round') return fillTemplate(STRINGS.cameraInvalid, values);
  return fillTemplate(p.reason === 'out-of-range' ? STRINGS.liveRoundAboveN : STRINGS.liveRoundInvalid, values);
}
