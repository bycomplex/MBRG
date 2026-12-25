import { readFileSync } from 'node:fs';
import { rotateContextBytes } from '@mbrg/build-map/importer';
import { readLibraryRegion, type LibraryRegion } from '../../src/core/map-library';

const LIBRARY = new URL('../../public/library/', import.meta.url);
export const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, LIBRARY)));
export const blobOf = (bytes: Uint8Array): Blob => {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy]);
};
export const contextBlob = (): Blob => blobOf(readLibrary('context.geojson'));
export const rotateContext = (bytes: Uint8Array, shift: number): Uint8Array => {
  const rotated = rotateContextBytes(bytes, shift);
  if (!rotated.ok) throw new Error(JSON.stringify(rotated.errors));
  return rotated.value;
};

export function readRegion(id: string): LibraryRegion {
  const parsed = readLibraryRegion(readLibrary(`regions/${id}.json`));
  if (!parsed.ok) throw new Error(`${id}: ${parsed.error}`);
  return parsed.value;
}

export function regionWithParts(id: string): LibraryRegion[] {
  const target = readRegion(id);
  return target.parts.length === 0 ? [target] : [target, ...target.parts.map(readRegion)];
}
