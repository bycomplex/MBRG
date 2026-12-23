// The private maps of the signed-in accounts (spec 052 M1: FR-952 to FR-954, FR-966 to FR-969, FR-971, FR-974). Create from an
// uploaded package, list, read the files, delete; the quotas; the sweeps. The validation itself runs in the child process of
// `package-validator.ts`; the volume is `user-map-files.ts`; this module decides.
//
// An upload goes through four steps, and the daily quota is charged only by the last one:
//   open    every refusal that needs no body byte (slot, daily quota, map count, account and volume space, validator queue);
//   stream  the route writes the body into the staging file the sink gives (the frame header is checked as soon as it arrives);
//   finish  the child validates and writes the package; a flagged one has its Commons flags confirmed (nothing is stored or
//           counted without an answer); the folder moves into `maps/<mapId>/<versionId>`; one transaction re-checks the quotas,
//           stores the map, its version and the upload;
//   abort   whatever happened, the staging file goes and the slot is given back.
// A kill between the move and the commit leaves a folder with no row: the sweep removes it at the next start.
//
// Logs carry closed words and counts only (no account, map, name, path or size). A refusal that is the client's own doing (an
// upload cut, a timer) is not logged: nothing was refused.

import { MAP_FILE_NAMES, UPLOAD_HEADER_MAX, UPLOAD_PREFIX_LENGTH, errorReply, isUserMapId, readUploadHeader } from '@mbrg/protocol';
import type { ErrorReply, MapFileName, OwnMap, OwnMapList } from '@mbrg/protocol';
import { flagErrorItems } from '@mbrg/shared';
import type { UploadSink } from '../http/body';
import type { LogSink } from '../http/log';
import { UPLOAD_REFUSALS } from '../http/log';
import { drawBytes } from '../secret';
import type { RandomBytes } from '../secret';
import { StoreError } from '../store/store';
import type { Store } from '../store/store';
import type { Clock } from '../clock';
import type { CommonsVerifier } from './commons';
import { STAGING_MAX_AGE_MS } from './settings';
import type { UserMapsSettings } from './settings';
import type { Scheduler, SchedulerHandle } from './scheduler';
import type { PackageValidator } from './package-validator';
import { isNoSpace } from './user-map-files';
import type { Staging, UserMapVolume } from './user-map-files';

export type Outcome<T> = { readonly ok: true; readonly reply: T } | { readonly ok: false; readonly error: ErrorReply };
export type Opening = { readonly kind: 'sink'; readonly sink: UploadSink } | { readonly kind: 'error'; readonly error: ErrorReply };

export interface SweepReport {
  /** Staged uploads removed. */
  readonly staging: number;
  /** Folders removed because no row names them (a kill between the move and the commit, a failed commit). */
  readonly folders: number;
  /** Version rows (and their folders) removed because nothing refers to them. */
  readonly versions: number;
  /** Map rows removed: deleted maps with no version left. */
  readonly maps: number;
}

export interface UserMapService {
  /**
   * The route's `openUpload`: every refusal before a body byte. `declared` is the `Content-Length`; `mapId` is the map a
   * re-import replaces (absent for a new map), which must be the owner's.
   */
  open(owner: string, declared: number, mapId?: string): Promise<Opening>;
  /** The route's decision once the body arrived: validate, store, commit. */
  finish(upload: UploadSink | undefined, owner: string): Promise<Outcome<OwnMap>>;
  /** The live maps of an owner, most recently changed first. */
  list(owner: string): Outcome<OwnMapList>;
  /** One file of the active version of an owner's map; any map that is not the owner's, or does not exist, is `unknown-map`. */
  file(owner: string, mapId: string, name: string): Promise<Outcome<{ readonly name: MapFileName; readonly bytes: Uint8Array }>>;
  /** Discards the pending edit of an owner's map (FR-973.5): the active version stays. Without one, nothing changes. */
  discard(owner: string, mapId: string): Promise<Outcome<OwnMap>>;
  /** Deletes a map of the owner (hidden at once, its unreferenced versions and files removed). */
  remove(owner: string, mapId: string): Promise<Outcome<true>>;
  /** One pass of the sweeps (see the header). `atStart` also removes every staged upload whatever its age (none can be in flight). */
  sweep(atStart?: boolean): Promise<SweepReport>;
  /** Runs the sweep now and then every hour on the scheduler. */
  startSweeps(scheduler: Scheduler): void;
  close(): void;
}

export interface UserMapServiceOptions {
  readonly store: Store;
  readonly clock: Clock;
  readonly settings: UserMapsSettings;
  readonly volume: UserMapVolume;
  readonly validator: PackageValidator;
  /** The Commons check of the `wikimedia-commons` flags (spec 052 FR-982); omitted, such a flag is never confirmed. */
  readonly commons?: CommonsVerifier;
  /** The source of the ids (a test passes its own); production: the platform's. */
  readonly random?: RandomBytes;
  readonly log: LogSink;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Upload rows are kept this long (a day plus a margin), then purged by the sweep. */
const UPLOAD_ROW_KEEP_MS = 2 * DAY_MS;
const SWEEP_EVERY_MS = 60 * 60 * 1000;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PREFIX_WINDOW = UPLOAD_PREFIX_LENGTH + UPLOAD_HEADER_MAX;

const unavailable = errorReply('unavailable');
const unknownMap = errorReply('unknown-map');
const fail = (error: ErrorReply): { readonly ok: false; readonly error: ErrorReply } => ({ ok: false, error });

/** A storage failure (never a programming error): the only throw a flow turns into `unavailable`. */
const isStorageFailure = (error: unknown): boolean => error instanceof StoreError && (error.code === 'store-failure' || error.code === 'database-locked');

interface UploadState {
  readonly owner: string;
  /** The map a re-import replaces; undefined for a new map. */
  readonly mapId: string | undefined;
  readonly staging: Staging;
  readonly declared: number;
  handle: { write(data: Uint8Array, offset: number, length: number): Promise<{ bytesWritten: number }>; close(): Promise<void> } | undefined;
  prefix: Buffer[];
  prefixBytes: number;
  headerOk: boolean;
  aborted: boolean;
  released: boolean;
}

export function createUserMapService(options: UserMapServiceOptions): UserMapService {
  const { store, clock, settings, volume, validator } = options;
  const log = options.log;
  const states = new WeakMap<UploadSink, UploadState>();
  /** Owners with an upload in flight (FR-965: one per account). */
  const inFlight = new Set<string>();
  /** Staging ids in flight (the hourly sweep never removes them) and the bytes their declared lengths reserve. */
  const stagingInFlight = new Set<string>();
  let reserved = 0;
  /** Versions between the move of their folder and the commit: the sweep must not mistake them for strays. */
  const committing = new Set<string>();
  /** Map ids whose folder is being created: between the `mkdir` and the `rename` the folder is empty and has no row yet. */
  const committingMaps = new Set<string>();
  let closed = false;

  const limits = { uploadBytes: settings.uploadBytes, maxSide: settings.maxSide, maxTerritories: settings.maxTerritories, maxFactions: settings.maxFactions };

  /** An opaque id of `length` characters of a-z 0-9, drawn without bias (a byte above 251 is not used). */
  function draw(length: number): string {
    let out = '';
    while (out.length < length) {
      for (const byte of drawBytes(length * 2, options.random)) {
        if (byte < 252 && out.length < length) out += ALPHABET[byte % 36];
      }
    }
    return out;
  }
  const hex = (): string => Buffer.from(drawBytes(16, options.random)).toString('hex');

  function refused(kind: (typeof UPLOAD_REFUSALS)[number], items?: readonly string[]): ErrorReply {
    log({ event: 'upload-refused', reason: kind });
    return items === undefined ? errorReply(kind) : errorReply(kind, items);
  }

  function guarded<T>(run: () => T): Outcome<T> {
    try {
      return { ok: true, reply: run() };
    } catch (error) {
      if (isStorageFailure(error)) return fail(unavailable);
      throw error;
    }
  }

  /** The quota rules, in the order of the plan. `others` is what other uploads in flight have reserved. */
  function quotaRefusal(owner: string, bytes: number, others: number, replaced?: string): ErrorReply | undefined {
    const now = Math.floor(clock.now());
    if (store.uploadsSince(owner, now - DAY_MS) >= settings.uploadsPerDay) return errorReply('upload-quota');
    // A re-import is no new map, and the versions it supersedes leave the account's count with it (FR-965: active + pending).
    if (replaced === undefined && store.userMapCount(owner) >= settings.mapsPerAccount) return errorReply('map-limit');
    if (store.ownerVersionBytes(owner) - (replaced === undefined ? 0 : supersededBytes(replaced)) + bytes > settings.accountBytes) return errorReply('account-storage-full');
    if (store.allVersionBytes() + others + bytes > settings.totalBytes) return errorReply('storage-full');
    return undefined;
  }

  /** The bytes a new version of this map takes out of its owner's quota: the pending one, and the active one too if it is replaced at once. */
  function supersededBytes(mapId: string): number {
    const map = store.userMap(mapId);
    if (map === undefined) return 0;
    const replaced = store.userMapRunning(mapId) === 0 ? [map.activeVersion, map.pendingVersion] : [map.pendingVersion];
    return replaced.reduce((sum, id) => sum + (id === null ? 0 : (store.mapVersion(id)?.bytes ?? 0)), 0);
  }

  function release(state: UploadState): void {
    if (state.released) return;
    state.released = true;
    inFlight.delete(state.owner);
    stagingInFlight.delete(state.staging.id);
    reserved -= state.declared;
  }

  async function open(owner: string, declared: number, mapId?: string): Promise<Opening> {
    if (closed) return { kind: 'error', error: unavailable };
    if (mapId !== undefined) {
      const found = guarded(() => ownMapOf(owner, mapId));
      if (!found.ok) return { kind: 'error', error: found.error };
      if (found.reply === undefined) return { kind: 'error', error: unknownMap };
    }
    if (inFlight.has(owner)) return { kind: 'error', error: refused('upload-in-progress') };
    // The slot is taken at once (before any wait), so two requests of one account never both pass.
    inFlight.add(owner);
    reserved += declared;
    const giveBack = (): void => {
      inFlight.delete(owner);
      reserved -= declared;
    };
    try {
      const load = validator.load();
      if (load.running > 0 && load.waiting >= settings.validatorQueue) {
        giveBack();
        return { kind: 'error', error: refused('validator-busy') };
      }
      const refusal = quotaRefusal(owner, declared, reserved - declared, mapId);
      if (refusal !== undefined) {
        giveBack();
        return { kind: 'error', error: refused(refusal.kind as (typeof UPLOAD_REFUSALS)[number]) };
      }
    } catch (error) {
      giveBack();
      if (isStorageFailure(error)) return { kind: 'error', error: refused('unavailable') };
      throw error;
    }
    const staging = volume.staging(hex());
    const state: UploadState = { owner, mapId, staging, declared, handle: undefined, prefix: [], prefixBytes: 0, headerOk: false, aborted: false, released: false };
    stagingInFlight.add(staging.id);
    try {
      state.handle = await volume.openStaging(staging);
    } catch (error) {
      release(state);
      return { kind: 'error', error: isNoSpace(error) ? refused('storage-full') : refused('unavailable') };
    }
    const sink: UploadSink = {
      async write(chunk) {
        if (state.aborted || state.handle === undefined) return undefined;
        if (!state.headerOk) {
          // The frame header is checked as soon as it has arrived: a bad magic or a hostile header stops the upload here.
          if (state.prefixBytes < PREFIX_WINDOW) {
            state.prefix.push(Buffer.from(chunk.subarray(0, PREFIX_WINDOW - state.prefixBytes)));
            state.prefixBytes += Math.min(chunk.length, PREFIX_WINDOW - state.prefixBytes);
          }
          const read = readUploadHeader(Buffer.concat(state.prefix), declared);
          if (!read.ok && read.kind === 'refused') return refused('invalid-package', [read.item]);
          if (read.ok) {
            state.headerOk = true;
            state.prefix = [];
          }
        }
        try {
          let at = 0;
          while (at < chunk.length) at += (await state.handle.write(chunk, at, chunk.length - at)).bytesWritten;
        } catch (error) {
          if (isNoSpace(error)) return refused('storage-full');
          throw error;
        }
        return undefined;
      },
      async end() {
        if (state.aborted || state.handle === undefined) return refused('unavailable');
        if (!state.headerOk) {
          // The whole body came and the header never completed: a body shorter than its own header.
          const read = readUploadHeader(Buffer.concat(state.prefix), declared);
          if (!read.ok) return refused('invalid-package', [read.kind === 'refused' ? read.item : 'size-mismatch']);
        }
        const handle = state.handle;
        state.handle = undefined;
        await handle.close();
        return undefined;
      },
      abort() {
        if (state.aborted) return;
        state.aborted = true;
        const handle = state.handle;
        state.handle = undefined;
        release(state);
        // The file is closed first and then removed (a removal of an open file can fail on Windows); nothing waits for it.
        void (async () => {
          try {
            await handle?.close();
          } catch {
            // closing a file that failed has nothing more to give
          }
          try {
            await volume.removeStaging(staging);
          } catch {
            // the sweep removes what is left
          }
        })();
      },
    };
    states.set(sink, state);
    return { kind: 'sink', sink };
  }

  function failureOf(outcome: { readonly ok: false; readonly kind: string; readonly items?: readonly string[] }): ErrorReply {
    switch (outcome.kind) {
      case 'invalid-package':
        return refused('invalid-package', outcome.items ?? []);
      case 'validator-busy':
        return refused('validator-busy');
      case 'validator-timeout':
        return refused('validator-timeout');
      default:
        return refused('unavailable');
    }
  }

  async function finish(upload: UploadSink | undefined, owner: string): Promise<Outcome<OwnMap>> {
    const state = upload === undefined ? undefined : states.get(upload);
    if (state === undefined || state.owner !== owner || state.aborted) return fail(unavailable);
    const outcome = await validator.validate({ staged: state.staging.file, outDir: state.staging.out, limits });
    if (!outcome.ok) {
      // Whatever the child wrote before it was stopped goes with the staged upload (the sink's abort removes the file).
      await volume.removeStaging(state.staging).catch(() => undefined);
      return fail(failureOf(outcome));
    }
    const checks = outcome.flags?.commons ?? [];
    if (checks.length > 0) {
      // The slot stays taken while Commons is asked; what may change meanwhile is read again inside the transaction.
      const confirmed =
        options.commons === undefined
          ? { ok: false as const, items: flagErrorItems(checks.map(({ slot }) => ({ kind: 'unverified-flag-licence' as const, slot }))) }
          : await options.commons.verify(owner, checks);
      if (closed || !confirmed.ok) {
        await volume.removeStaging(state.staging).catch(() => undefined);
        // A service closing meanwhile says so, whatever Commons answered: the package may be fine.
        return fail(closed || confirmed.ok ? refused('unavailable') : refused('invalid-package', confirmed.items));
      }
    }
    const replaced = state.mapId;
    const mapId = replaced ?? `u-${draw(26)}`;
    const versionId = `v-${draw(26)}`;
    const now = Math.floor(clock.now());
    committing.add(versionId);
    committingMaps.add(mapId);
    // What a failed commit leaves goes with it: the whole folder of a new map, only the new version of an existing one.
    const undo = (): Promise<void> => (replaced === undefined ? volume.removeMap(mapId) : volume.removeVersion(mapId, versionId)).catch(() => undefined);
    let reply: OwnMap | undefined;
    try {
      try {
        await volume.commit(state.staging, mapId, versionId);
      } catch (error) {
        await volume.removeStaging(state.staging).catch(() => undefined);
        return fail(isNoSpace(error) ? refused('storage-full') : refused('unavailable'));
      }
      let refusal: ErrorReply | undefined;
      try {
        refusal = store.transaction(() => {
          // The rules are checked again with what the package really holds: only now is the upload counted (FR-966).
          // The account may have been deleted while the child validated: nothing is written for it (the folder goes below).
          if (store.getAccount(owner) === undefined) return errorReply('unauthorized');
          const map = replaced === undefined ? undefined : ownMapOf(owner, replaced);
          if (replaced !== undefined && map === undefined) return unknownMap;
          const again = quotaRefusal(owner, outcome.bytes, reserved - state.declared, replaced);
          if (again !== undefined) return again;
          if (replaced === undefined) store.insertUserMap({ id: mapId, owner, createdMs: now });
          const number = store.lastVersionNumber(mapId) + 1;
          store.insertMapVersion({
            id: versionId,
            mapId,
            number,
            name: outcome.name,
            digest: outcome.digest,
            bytes: outcome.bytes,
            territories: outcome.territories,
            factions: outcome.factions,
            flagsSha256: outcome.flags?.sha256 ?? null,
            provenanceJson: outcome.flags?.provenanceJson ?? null,
            createdMs: now,
          });
          // FR-972, FR-973: at once with no match in lobby or running (the same transaction creates matches), pending otherwise.
          const waits = map !== undefined && store.userMapRunning(mapId) > 0;
          store.setMapPointers(mapId, waits ? map.active : versionId, waits ? versionId : null, now);
          store.insertUpload(owner, now);
          reply = ownMapReply(mapId);
          return undefined;
        });
      } catch (error) {
        await undo();
        if (isStorageFailure(error)) return fail(refused('unavailable'));
        throw error;
      }
      if (refusal !== undefined) {
        await undo();
        if (refusal.kind === 'unauthorized' || refusal.kind === 'unknown-map') return fail(refusal);
        return fail(refused(refusal.kind as (typeof UPLOAD_REFUSALS)[number]));
      }
    } finally {
      committing.delete(versionId);
      committingMaps.delete(mapId);
    }
    log({ event: 'user-map-saved' });
    // The versions this one superseded and no match uses go now; a failure is left to the sweep.
    if (replaced !== undefined) await purgeUnreferenced().catch(() => undefined);
    return { ok: true, reply: reply as OwnMap };
  }

  /** The owner's view of a live map with an active version (inside or outside a transaction), or undefined. */
  function ownMapReply(mapId: string): OwnMap | undefined {
    const map = store.userMap(mapId);
    const version = map === undefined || map.activeVersion === null ? undefined : store.mapVersion(map.activeVersion);
    if (map === undefined || version === undefined) return undefined;
    const pending = map.pendingVersion === null ? undefined : store.mapVersion(map.pendingVersion);
    return {
      id: map.id,
      name: version.name,
      version: version.number,
      digest: version.digest,
      territories: version.territories,
      factions: version.factions,
      bytes: version.bytes,
      flags: version.flagsSha256 !== null,
      updatedAt: map.updatedMs,
      ...(pending === undefined ? {} : { pending: { version: pending.number, runningMatches: store.userMapRunning(map.id) } }),
    };
  }

  async function discard(owner: string, mapId: string): Promise<Outcome<OwnMap>> {
    const now = Math.floor(clock.now());
    const done = guarded(() =>
      store.transaction(() => {
        const found = ownMapOf(owner, mapId);
        if (found === undefined) return undefined;
        if (store.userMap(mapId)?.pendingVersion !== null) store.setMapPointers(mapId, found.active, null, now);
        return ownMapReply(mapId);
      }),
    );
    if (!done.ok) return done;
    if (done.reply === undefined) return fail(unknownMap);
    await purgeUnreferenced().catch(() => undefined);
    return { ok: true, reply: done.reply };
  }

  function list(owner: string): Outcome<OwnMapList> {
    return guarded(() => {
      const items: OwnMap[] = [];
      for (const map of store.userMapsOf(owner)) {
        const item = ownMapReply(map.id);
        if (item !== undefined) items.push(item);
      }
      return { items };
    });
  }

  /** The owner's live map with an active version, or undefined: an unknown id, another account's map and a deleted one all alike. */
  function ownMapOf(owner: string, mapId: string): { readonly id: string; readonly active: string } | undefined {
    if (!isUserMapId(mapId)) return undefined;
    const map = store.userMap(mapId);
    if (map === undefined || map.owner !== owner || map.deletedMs !== null || map.activeVersion === null) return undefined;
    return { id: map.id, active: map.activeVersion };
  }

  async function file(owner: string, mapId: string, name: string): Promise<Outcome<{ readonly name: MapFileName; readonly bytes: Uint8Array }>> {
    const fixed = MAP_FILE_NAMES.find((n) => n === name);
    const found = guarded(() => ownMapOf(owner, mapId));
    if (!found.ok) return found;
    // A flag atlas is served by match link only (FR-977): on this route it is as unknown as the map itself.
    if (found.reply === undefined || fixed === undefined) return fail(unknownMap);
    try {
      return { ok: true, reply: { name: fixed, bytes: await volume.readFile(found.reply.id, found.reply.active, fixed) } };
    } catch {
      return fail(unavailable);
    }
  }

  async function purgeUnreferenced(): Promise<{ versions: number; maps: number }> {
    let versions = 0;
    let maps = 0;
    for (const version of store.unreferencedVersions()) {
      if (committing.has(version.id)) continue;
      try {
        if (store.transaction(() => store.deleteMapVersion(version.id))) {
          await volume.removeVersion(version.mapId, version.id);
          versions += 1;
        }
      } catch (error) {
        // A version bound to a match since the read stays; a storage failure is retried by the next sweep.
        if (!(error instanceof StoreError)) throw error;
      }
    }
    for (const mapId of store.deletedMapsWithoutVersions()) {
      try {
        if (store.transaction(() => store.deleteUserMap(mapId))) {
          await volume.removeMap(mapId);
          maps += 1;
        }
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
      }
    }
    return { versions, maps };
  }

  async function remove(owner: string, mapId: string): Promise<Outcome<true>> {
    const found = guarded(() => ownMapOf(owner, mapId));
    if (!found.ok) return found;
    if (found.reply === undefined) return fail(unknownMap);
    const now = Math.floor(clock.now());
    const done = guarded(() =>
      store.transaction(() => {
        const marked = store.markMapDeleted(mapId, now);
        store.setMapPointers(mapId, null, null, now);
        return marked;
      }),
    );
    if (!done.ok) return done;
    // Gone for its owner from this moment; the files of versions no match refers to go now, the rest with their last match.
    try {
      await purgeUnreferenced();
    } catch {
      // the sweep finishes it
    }
    log({ event: 'user-map-deleted' });
    return { ok: true, reply: true };
  }

  async function sweep(atStart = false): Promise<SweepReport> {
    const now = Math.floor(clock.now());
    let staging = 0;
    for (const entry of volume.listStaging()) {
      if (stagingInFlight.has(entry.id)) continue;
      if (!atStart && now - entry.modifiedMs < STAGING_MAX_AGE_MS) continue;
      await volume.removeStaging(volume.staging(entry.id)).catch(() => undefined);
      staging += 1;
    }
    // The maps of accounts that were deleted are nobody's: they go like a map their owner deleted.
    for (const mapId of store.orphanUserMaps()) {
      store.transaction(() => {
        store.markMapDeleted(mapId, now);
        store.setMapPointers(mapId, null, null, now);
      });
    }
    const purged = await purgeUnreferenced();
    let folders = 0;
    for (const entry of volume.listMaps()) {
      const map = store.userMap(entry.mapId);
      if (map === undefined) {
        // No row names the folder: a package moved in and never committed.
        if (!committingMaps.has(entry.mapId) && !entry.versions.some((v) => committing.has(v))) {
          await volume.removeMap(entry.mapId).catch(() => undefined);
          folders += 1;
        }
        continue;
      }
      for (const versionId of entry.versions) {
        if (committing.has(versionId)) continue;
        const row = store.mapVersion(versionId);
        if (row === undefined || row.mapId !== entry.mapId) {
          await volume.removeVersion(entry.mapId, versionId).catch(() => undefined);
          folders += 1;
        }
      }
    }
    store.transaction(() => store.purgeUploadsBefore(now - UPLOAD_ROW_KEEP_MS));
    return { staging, folders, versions: purged.versions, maps: purged.maps };
  }

  const timer: { handle?: SchedulerHandle } = {};
  let armed: Scheduler | undefined;

  const runSweep = async (atStart: boolean): Promise<void> => {
    try {
      const report = await sweep(atStart);
      log({ event: 'user-maps-sweep', ...report, failed: false });
    } catch {
      log({ event: 'user-maps-sweep', staging: 0, folders: 0, versions: 0, maps: 0, failed: true });
    }
    if (armed !== undefined && !closed) timer.handle = armed.at(Math.floor(clock.now()) + SWEEP_EVERY_MS, () => void runSweep(false));
  };

  return {
    open,
    finish,
    list,
    file,
    discard,
    remove,
    sweep,
    startSweeps(scheduler) {
      armed = scheduler;
      void runSweep(true);
    },
    close() {
      closed = true;
      if (timer.handle !== undefined) armed?.cancel(timer.handle);
      delete timer.handle;
    },
  };
}
