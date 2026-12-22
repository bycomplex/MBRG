// Pure per-tab back-navigation trail for non-live screens (no history API).
// Stores a short, versioned list of normalised same-origin relative addresses (`pathname + search`).
// Secret/auth params and hashes are never stored; revisiting a screen cuts the trail there to prevent loops.
export const START_HREF = '?start=1';
export const TRAIL_KEY = 'mbrg:nav-trail:v1';
const TRAIL_VERSION = 1;
const MAX_TRAIL = 12;

export interface TrailStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredTrail {
  readonly v: number;
  readonly items: readonly string[];
}

const STRIP_PARAMS = new Set([
  'signin',
  'code',
  'state',
  'token',
  'host',
  'hostToken',
  'player',
  'playerToken',
  'session',
  'secret',
  'sig',
  'key',
]);

/** Validates that a value is a safe same-origin relative address (`/path...`, no protocol/backslash/hash). */
export function isSafeRelativeHref(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('#') || value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) return false;
  return true;
}

/**
 * Normalises a relative `pathname + search` by removing auth/secret query parameters and any hash.
 * Returns undefined if the result is not a safe same-origin relative address.
 */
export function normalizeTrailHref(pathname: string, search: string): string | undefined {
  const safePath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  if (safePath.startsWith('//') || safePath.includes('\\')) return undefined;
  const rawParams = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const [k, v] of rawParams.entries()) {
    if (STRIP_PARAMS.has(k) || STRIP_PARAMS.has(k.toLowerCase())) continue;
    kept.append(k, v);
  }
  const query = kept.toString();
  const href = query === '' ? safePath : `${safePath}?${query}`;
  return isSafeRelativeHref(href) ? href : undefined;
}

/**
 * Coarse screen identity so consecutive variants of the same screen (e.g. `?maps=1` vs `?maps=1&x=2`)
 * collapse into a single trail entry and never create a "Volver does nothing" step.
 */
export function screenKeyOf(href: string): string {
  const qIndex = href.indexOf('?');
  const pathname = qIndex === -1 ? href : href.slice(0, qIndex);
  const params = new URLSearchParams(qIndex === -1 ? '' : href.slice(qIndex + 1));
  if (params.has('match')) return `${pathname}|match:${params.get('match') ?? ''}`;
  if (params.has('import')) return `${pathname}|import`;
  if (params.has('maps')) return `${pathname}|maps`;
  if (params.has('create')) return `${pathname}|create`;
  if (params.has('start')) return `${pathname}|start`;
  return `${pathname}|default`;
}

/** Reads and validates the stored trail; returns [] when missing, corrupt, wrong version, or blocked. */
export function readTrail(storage: TrailStorage | undefined): string[] {
  if (storage === undefined) return [];
  let raw: string | null;
  try {
    raw = storage.getItem(TRAIL_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<StoredTrail>;
    if (parsed === null || typeof parsed !== 'object' || parsed.v !== TRAIL_VERSION || !Array.isArray(parsed.items)) {
      return [];
    }
    const items: string[] = [];
    for (const item of parsed.items) {
      if (!isSafeRelativeHref(item)) return [];
      items.push(item);
    }
    return items.slice(-MAX_TRAIL);
  } catch {
    return [];
  }
}

function writeTrail(storage: TrailStorage | undefined, items: readonly string[]): void {
  if (storage === undefined) return;
  try {
    const payload: StoredTrail = { v: TRAIL_VERSION, items: items.slice(-MAX_TRAIL) };
    storage.setItem(TRAIL_KEY, JSON.stringify(payload));
  } catch {
    // Storage full or blocked: back links safely fall back to `?start=1`.
  }
}

/** Resets the trail to the start screen (called when landing on `?start=1` / `/`). */
export function resetTrail(storage: TrailStorage | undefined, currentHref: string): void {
  const safe = isSafeRelativeHref(currentHref) ? currentHref : undefined;
  writeTrail(storage, safe === undefined ? [] : [safe]);
}

/**
 * Records the current screen in the trail and returns the plain `href` for its "Volver" link.
 * - If the same screen is already in the trail, cuts the trail there instead of appending (no loops).
 * - If it is the first entry (or storage is unavailable/corrupt), returns `fallback` (`?start=1`).
 */
export function recordScreen(
  storage: TrailStorage | undefined,
  currentHref: string,
  fallback: string = START_HREF,
): string {
  const safe = isSafeRelativeHref(currentHref) ? currentHref : undefined;
  if (safe === undefined) return fallback;
  const currentKey = screenKeyOf(safe);
  const trail = readTrail(storage);
  const existingIndex = trail.findIndex((entry) => screenKeyOf(entry) === currentKey);
  const next = existingIndex >= 0 ? [...trail.slice(0, existingIndex), safe] : [...trail, safe];
  const trimmed = next.slice(-MAX_TRAIL);
  writeTrail(storage, trimmed);
  const prev = trimmed.length >= 2 ? trimmed[trimmed.length - 2] : undefined;
  return prev !== undefined && isSafeRelativeHref(prev) ? prev : fallback;
}

/**
 * Replaces the active import step with `nextHref` (e.g. `?maps=1` after upload succeeds),
 * so pressing "Volver" on the destination never returns to the finished import screen.
 */
export function replaceTrailScreen(
  storage: TrailStorage | undefined,
  fromScreenKey: string,
  nextHref: string,
): void {
  const safe = isSafeRelativeHref(nextHref) ? nextHref : undefined;
  if (safe === undefined) return;
  const trail = readTrail(storage);
  const without = trail.filter((entry) => screenKeyOf(entry) !== fromScreenKey);
  const nextKey = screenKeyOf(safe);
  const existingIndex = without.findIndex((entry) => screenKeyOf(entry) === nextKey);
  const next = existingIndex >= 0 ? [...without.slice(0, existingIndex), safe] : [...without, safe];
  writeTrail(storage, next.slice(-MAX_TRAIL));
}

/**
 * Drops a screen entry (e.g. a finished import before navigating to `?create=1&map=...`),
 * so pressing "Volver" on the destination goes to the screen before the import.
 */
export function dropTrailScreen(storage: TrailStorage | undefined, screenKey: string): void {
  const trail = readTrail(storage);
  const without = trail.filter((entry) => screenKeyOf(entry) !== screenKey);
  if (without.length !== trail.length) writeTrail(storage, without);
}
