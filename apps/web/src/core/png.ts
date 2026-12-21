// The id image PNG decoder moved to `@mbrg/shared` (spec 052 T1.1, so the server decodes with the same code).
// This module keeps the viewer's import path and names unchanged.
export { decodeIdPng } from '@mbrg/shared';
export type { DecodedImage, Inflate, InvalidPng } from '@mbrg/shared';
