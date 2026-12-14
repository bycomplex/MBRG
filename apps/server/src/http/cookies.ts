// What the pipeline reads of the cookie and Origin headers (spec 048 FR-823, FR-833). The values themselves are read by the
// pure `core/auth.ts`; this file only says whether a request carries the session cookie and whether a write may proceed.

/**
 * Whether the `Cookie` header carries a cookie called `name` (the session's), valid or not: a request that names it is a browser
 * request with credentials, so a write must prove where it came from (FR-833). A match is a whole name at a pair boundary.
 */
export function carriesSession(header: string | undefined, name: string): boolean {
  if (header === undefined) return false;
  return header.split(';').some((pair) => pair.trimStart().startsWith(`${name}=`));
}

/** The `Origin` header when exactly one is present, `null` (the text) included; none or several: undefined. */
export const singleOrigin = (all: readonly string[] | undefined): string | undefined => (all !== undefined && all.length === 1 ? all[0] : undefined);

/** FR-833: a write that carries the session cookie must come from the viewer's own origin; a missing or foreign `Origin` is refused. */
export const originAllowed = (origin: string | undefined, viewerOrigin: string): boolean => origin !== undefined && origin === viewerOrigin;

/** Methods that change nothing and need no origin proof (a GET never writes, spec 048 FR-833). */
export const isWrite = (method: string): boolean => method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
