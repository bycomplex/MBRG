// Spec 052 FR-978, FR-979, FR-982: turns prepared flags into the optional package members shared by the
// advanced importer's convert step and the map library's create action: flags.png atlas, provenance.json
// manifest and presentation.json with the flag descriptor and slots. No flags -> no extra members (FR-984).
import type { BuiltPresentation } from '@mbrg/build-map/importer';
import type { FlagProvenance, FlagProvenanceEntry } from '@mbrg/shared';
import type { ImportErrorItem } from '../core/import-errors';
import type { ConvertedPackage } from '../core/import-messages';
import type { ImportSession } from '../core/import-session';
import { STRINGS } from '../core/strings';
import { isFlagEntryValid, type PreparedFlagEntry } from './import-flags';

export interface FlagPackageFiles {
  readonly atlas: Uint8Array;
  readonly provenance: Uint8Array;
  readonly presentation: Uint8Array;
}

export type FlagPackageResult =
  | { readonly ok: true; readonly files?: FlagPackageFiles }
  | { readonly ok: false; readonly items: readonly ImportErrorItem[] };

export interface FlagPackageRequest {
  readonly session: ImportSession;
  readonly pkg: ConvertedPackage;
  /** Flags keyed by faction key, as the state or the library request names them. */
  readonly flags: ReadonlyMap<string, PreparedFlagEntry>;
  /** Factions of the converted map source: key and name, in the same order as the package. */
  readonly factions: readonly { readonly key: string; readonly name: string }[];
}

/**
 * FR-978, FR-979, FR-982: packs the valid flags that match a converted faction into one atlas, builds the
 * provenance manifest and rewrites presentation.json with the descriptor and slot numbers. FR-984: with no
 * valid flag matched it succeeds without files, so the package stays byte for byte as it was.
 */
export async function packageFlags(request: FlagPackageRequest): Promise<FlagPackageResult> {
  const { session, pkg, flags, factions } = request;
  if (flags.size === 0) return { ok: true };
  try {
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const pres = JSON.parse(decoder.decode(pkg.files['presentation.json'])) as BuiltPresentation & {
      flags?: unknown;
      factions: Array<BuiltPresentation['factions'][number] & { flag?: number }>;
    };
    const nameToEntry = new Map<string, PreparedFlagEntry>();
    for (const faction of factions) {
      const entry = flags.get(faction.key);
      if (entry !== undefined && isFlagEntryValid(entry)) nameToEntry.set(faction.name, entry);
    }
    const inputs: { key: string; bytes: Uint8Array }[] = [];
    const entryById = new Map<string, PreparedFlagEntry>();
    const factionFlagId = new Map<number, string>();
    for (const pf of pres.factions) {
      if (pf.name === undefined) continue;
      const entry = nameToEntry.get(pf.name);
      if (entry === undefined) continue;
      factionFlagId.set(pf.id, entry.id);
      if (!entryById.has(entry.id)) {
        entryById.set(entry.id, entry);
        inputs.push({ key: entry.id, bytes: entry.cell.bytes });
      }
    }
    if (inputs.length === 0) return { ok: true };
    const packed = await session.run({ job: 'flag-atlas', flags: inputs });
    if (!packed.ok) {
      return {
        ok: false,
        items: packed.errors.map((e) => ({ title: STRINGS.flagErrAtlasEncodeTitle, detail: e.kind })),
      };
    }
    const slotById = new Map(packed.atlas.slots.map((s) => [s.key, s]));
    const provEntries: FlagProvenanceEntry[] = [];
    for (const s of packed.atlas.slots) {
      const entry = entryById.get(s.key);
      if (entry === undefined || !isFlagEntryValid({ ...entry, cell: { bytes: entry.cell.bytes, sha256: s.cellSha256 } })) {
        return {
          ok: false,
          items: [{ title: STRINGS.flagErrInvalidCellTitle, detail: STRINGS.flagErrInvalidCellDetail }],
        };
      }
      provEntries.push({
        slot: s.slot,
        cellSha256: s.cellSha256,
        ...entry.provenance,
      });
    }
    const nextPres = {
      ...pres,
      flags: packed.atlas.descriptor,
      factions: pres.factions.map((pf) => {
        const fid = factionFlagId.get(pf.id);
        const slotInfo = fid === undefined ? undefined : slotById.get(fid);
        return slotInfo === undefined ? pf : { ...pf, flag: slotInfo.slot };
      }),
    };
    const manifest: FlagProvenance = {
      atlasSha256: packed.atlas.descriptor.sha256,
      flags: provEntries,
    };
    return {
      ok: true,
      files: {
        atlas: packed.atlas.bytes,
        provenance: encoder.encode(JSON.stringify(manifest)),
        presentation: encoder.encode(JSON.stringify(nextPres)),
      },
    };
  } catch {
    return {
      ok: false,
      items: [{ title: STRINGS.flagErrAtlasEncodeTitle, detail: STRINGS.flagErrAtlasEncodeDetail }],
    };
  }
}
