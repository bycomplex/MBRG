// The package check of the viewer (FR-133), kept in `shared` since spec 052 so the server runs the very same check on an upload.
import { checkIdImage } from './id-image';
import type { ValidationError } from './errors';
import type { IdImageError, PresentationError } from './package-errors';
import { checkPresentation } from './presentation';
import { validateMap } from './validate';

/** Any error that stops a package before it is used (FR-133). */
export type PackageError = ValidationError | PresentationError | IdImageError;

/**
 * Map validation, then the presentation check, then the id image check (FR-133).
 * An invalid map is reported alone (the other two checks start from a valid map);
 * otherwise the presentation errors come first and the image errors after them.
 */
export function checkPackage(
  map: unknown,
  presentation: unknown,
  width: number,
  height: number,
  values: ArrayLike<number>,
): PackageError[] {
  const m = validateMap(map);
  if (!m.ok) return m.errors;
  const errors: PackageError[] = [];
  const p = checkPresentation(map, presentation);
  if (!p.ok) errors.push(...p.errors);
  const i = checkIdImage(map, width, height, values);
  if (!i.ok) errors.push(...i.errors);
  return errors;
}
