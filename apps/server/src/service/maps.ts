// The map list of the server (spec 008 FR-232 `unknown-map`, FR-235, FR-250, FR-281 (j)): map ids and the package folders of
// the settings; `file` serves the three files of a listed package by their fixed names only.
// The shell reads the three files, hashes `mapDigestBytes(files)` with SHA-256 and parses map.json; the protocol and the
// core stay pure (PD8). A listed folder that cannot be read gives `map: null` and an empty digest, which the core
// reports as map validation errors (a missing or unreadable package is never a match).
// Spec 050: a presentation.json that declares a `flags` descriptor also names an atlas file (flags.png or flags.webp). The
// digest stays the three-file digest (the atlas is bound through the sha256 inside presentation.json); the package is
// refused like a missing core file unless the atlas exists, passes the header checks and has the declared sha256.

import { createReadStream, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { MAP_FILE_NAMES, MAP_NAMES_FILE, mapDigestBytes } from '@mbrg/protocol';
import type { MapFileName } from '@mbrg/protocol';
import { FLAG_ATLAS_MAX_BYTES, FLAG_FILE_NAMES, checkFlagAtlasHeader, isFlagsDescriptor, validateMap } from '@mbrg/shared';
import type { FlagFileName, FlagsDescriptor } from '@mbrg/shared';
import { sha256Bytes } from './ids';

/** A listed map as read from its folder: the parsed map.json (unknown: validated by the core) and the package digest. */
export interface LoadedMap {
  readonly map: unknown;
  /** The 64-hex map digest of the three files, or '' when the package could not be read. */
  readonly digest: string;
}

/** One file of a listed map package as served to the viewer (FR-281 (j)): its size now and a fresh stream of its stored bytes. */
export interface MapFile {
  readonly name: MapFileName;
  readonly size: number;
  /** Opens a new read stream of the file (one per request; the caller consumes or destroys it). */
  open(): Readable;
}

/** A verified flag atlas, read once: its bytes, and the sha256 the package's presentation data declares for exactly these bytes. */
export interface FlagAtlas {
  readonly name: FlagFileName;
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

export interface MapCatalog {
  /** The listed map ids in the order of the settings. */
  ids(): readonly string[];
  /** The map of a listed id (read from disk now), or undefined when the id is not in the list (`unknown-map`). */
  load(mapId: string): LoadedMap | undefined;
  /**
   * One of the three files of a listed package (FR-281 (j)): undefined when the map id is not listed, `null` when the file
   * cannot be read. The name is only compared with the three fixed names (never joined as given), so no request text can
   * name a path outside the package folder; the caller checks the name first. Optional so that a hand-written catalog of
   * the earlier tests stays valid: a catalog without it serves no file (`unknown-map`); `createMapCatalog` always has it.
   */
  file?(mapId: string, name: MapFileName): MapFile | null | undefined;
  /**
   * Spec 050 FR-913: the flag atlas of a listed package. undefined: the map id is not listed; `'absent'`: the package declares
   * no atlas of this name (a file lying in the folder is never served); `'unreadable'`: it declares one that cannot be read
   * or fails the checks of FR-907 (the package is refused, FR-908); otherwise the verified bytes. The name is compared with
   * the two fixed names (never joined as given). Optional like `file`: a catalog without it serves no atlas.
   */
  flagAtlas?(mapId: string, name: FlagFileName): FlagAtlas | 'absent' | 'unreadable' | undefined;
  /**
   * The English names file of a listed map (`MAP_NAMES_FILE`), as stored. undefined: the map id is not listed; `null`: there
   * is none that can be served. It is outside the package and its digest: `load` never reads it, so a missing or broken one
   * changes nothing for a match. The reader decides whether it fits the map (`withEnglishNames`). Optional like `file`.
   */
  namesFile?(mapId: string): Uint8Array | null | undefined;
}

/** The largest names file served: far above the largest a built-in map needs. */
export const NAMES_FILE_MAX_BYTES = 1024 * 1024;

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** Whether `name` is exactly one of the two flag atlas file names (spec 050 FR-913). */
export const isFlagFileName = (name: unknown): name is FlagFileName => typeof name === 'string' && (FLAG_FILE_NAMES as readonly string[]).includes(name);

/**
 * The atlas a presentation.json declares, verified (spec 050 FR-907, FR-908). `none`: no `flags` member (a text that is not a
 * JSON object counts as none: the core validates the presentation, not the catalog); `invalid`: a descriptor out of its bounds,
 * or an atlas that is missing, over 2 MiB, of the wrong type or size, or with another sha256.
 */
type Declared = { readonly kind: 'none' } | { readonly kind: 'invalid' } | { readonly kind: 'ok'; readonly descriptor: FlagsDescriptor; readonly bytes: Uint8Array };

function declaredAtlas(folder: string, presentation: Uint8Array): Declared {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(presentation).toString('utf8'));
  } catch {
    return { kind: 'none' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || !hasOwn(parsed, 'flags')) return { kind: 'none' };
  const descriptor: unknown = (parsed as Record<string, unknown>).flags;
  if (!isFlagsDescriptor(descriptor)) return { kind: 'invalid' };
  // The joined name is one of the two fixed constants (the descriptor passed the allowlist), never the package's own text.
  const fixed = FLAG_FILE_NAMES.find((n) => n === descriptor.file);
  if (fixed === undefined) return { kind: 'invalid' };
  let bytes: Uint8Array;
  try {
    // Look before reading: a directory or a file past the limit is refused without being read into memory (FR-907).
    const path = join(folder, fixed);
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > FLAG_ATLAS_MAX_BYTES) return { kind: 'invalid' };
    bytes = Uint8Array.from(readFileSync(path));
  } catch {
    return { kind: 'invalid' };
  }
  if (!checkFlagAtlasHeader(bytes, descriptor).ok || sha256Bytes(bytes) !== descriptor.sha256) return { kind: 'invalid' };
  return { kind: 'ok', descriptor, bytes };
}

/** Whether `name` is exactly one of the three file names of a package (FR-281 (j)). */
export const isMapFileName = (name: unknown): name is MapFileName => typeof name === 'string' && (MAP_FILE_NAMES as readonly string[]).includes(name);

/**
 * The map the core gets for a step of a match (FR-250): the parsed map.json of the package listed under the match's map
 * id when the package can be read, has the stored map digest and passes validation; otherwise null, and the core halts
 * the match with `map-changed`. Read at the moment of the step, never cached across decisions.
 */
export function mapForStep(catalog: MapCatalog, mapId: string, storedDigest: string): unknown {
  const loaded = catalog.load(mapId);
  if (loaded === undefined || loaded.digest === '' || loaded.digest !== storedDigest) return null;
  return validateMap(loaded.map).ok ? loaded.map : null;
}

/** The immutable versions of private maps kept parsed, most recently used last. */
export const BOUND_MAP_CACHE = 4;

/**
 * The map the core gets for a step of a match on a private map (spec 052 FR-971): the package of the version the match is
 * bound to, read and verified like a listed one (`mapForStep` over its folder): its digest must be the one stored with the
 * match. A version is immutable, so a verified one is cached and a step does not parse a large map again; a package that is
 * missing or altered gives null (the core halts the match with `map-changed`) and is not cached.
 */
export interface BoundMaps {
  load(version: { readonly id: string; readonly mapId: string }, storedDigest: string): unknown;
  /** One of the three files of a version as stored (FR-977), or null when it cannot be read. */
  file(version: { readonly id: string; readonly mapId: string }, name: MapFileName): MapFile | null;
  /** The flag atlas of a version, verified (spec 050 FR-907), as `MapCatalog.flagAtlas` answers for a listed map. */
  flagAtlas(version: { readonly id: string; readonly mapId: string }, name: FlagFileName): FlagAtlas | 'absent' | 'unreadable';
}

export function createBoundMaps(folderOf: (mapId: string, versionId: string) => string, capacity: number = BOUND_MAP_CACHE): BoundMaps {
  const verified = new Map<string, { readonly digest: string; readonly map: unknown }>();
  return {
    file(version, name) {
      return createMapCatalog({ [version.mapId]: folderOf(version.mapId, version.id) }).file!(version.mapId, name) ?? null;
    },
    flagAtlas(version, name) {
      return createMapCatalog({ [version.mapId]: folderOf(version.mapId, version.id) }).flagAtlas!(version.mapId, name) ?? 'unreadable';
    },
    load(version, storedDigest) {
      const cached = verified.get(version.id);
      if (cached !== undefined) {
        // Most recently used goes to the end: the first key is the one to drop.
        verified.delete(version.id);
        verified.set(version.id, cached);
        return cached.digest === storedDigest ? cached.map : null;
      }
      const map = mapForStep(createMapCatalog({ [version.mapId]: folderOf(version.mapId, version.id) }), version.mapId, storedDigest);
      if (map === null) return null;
      verified.set(version.id, { digest: storedDigest, map });
      if (verified.size > capacity) verified.delete(verified.keys().next().value as string);
      return map;
    },
  };
}

/** The catalog of the settings' `maps` (id -> package folder). Only own ids are listed. */
export const createMapCatalog = (folders: Readonly<Record<string, string>>): MapCatalog => ({
  ids: () => Object.keys(folders),
  load(mapId: string): LoadedMap | undefined {
    if (typeof mapId !== 'string' || !hasOwn(folders, mapId)) return undefined;
    const folder = folders[mapId] as string;
    const files = {} as Record<MapFileName, Uint8Array>;
    try {
      for (const name of MAP_FILE_NAMES) files[name] = Uint8Array.from(readFileSync(join(folder, name)));
    } catch {
      return { map: null, digest: '' };
    }
    let map: unknown = null;
    try {
      map = JSON.parse(Buffer.from(files['map.json']).toString('utf8'));
    } catch {
      map = null;
    }
    // Spec 050 FR-908: a declared atlas that fails its checks refuses the package like a missing core file.
    if (declaredAtlas(folder, files['presentation.json']).kind === 'invalid') return { map: null, digest: '' };
    return { map, digest: sha256Bytes(mapDigestBytes(files)) };
  },
  file(mapId: string, name: MapFileName): MapFile | null | undefined {
    if (typeof mapId !== 'string' || !hasOwn(folders, mapId)) return undefined;
    // The joined name is one of the fixed constants, never the caller's text.
    const fixed = MAP_FILE_NAMES.find((n) => n === name);
    if (fixed === undefined) throw new RangeError('not a map file name');
    const path = join(folders[mapId] as string, fixed);
    let size: number;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) return null;
      size = stat.size;
    } catch {
      return null;
    }
    return { name: fixed, size, open: () => createReadStream(path) };
  },
  namesFile(mapId: string): Uint8Array | null | undefined {
    if (typeof mapId !== 'string' || !hasOwn(folders, mapId)) return undefined;
    const path = join(folders[mapId] as string, MAP_NAMES_FILE);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > NAMES_FILE_MAX_BYTES) return null;
      return Uint8Array.from(readFileSync(path));
    } catch {
      return null;
    }
  },
  flagAtlas(mapId: string, name: FlagFileName): FlagAtlas | 'absent' | 'unreadable' | undefined {
    if (typeof mapId !== 'string' || !hasOwn(folders, mapId)) return undefined;
    const fixed = FLAG_FILE_NAMES.find((n) => n === name);
    if (fixed === undefined) throw new RangeError('not a flag atlas file name');
    const folder = folders[mapId] as string;
    let presentation: Uint8Array;
    try {
      presentation = Uint8Array.from(readFileSync(join(folder, 'presentation.json')));
    } catch {
      return 'unreadable';
    }
    const declared = declaredAtlas(folder, presentation);
    if (declared.kind === 'none') return 'absent';
    if (declared.kind === 'invalid') return 'unreadable';
    // A valid package that declares the other format has no atlas of this name.
    if (declared.descriptor.file !== fixed) return 'absent';
    return { name: fixed, sha256: declared.descriptor.sha256, bytes: declared.bytes };
  },
});
