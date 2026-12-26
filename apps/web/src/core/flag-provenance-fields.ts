// Spec 052 FR-979, FR-980, FR-982: shared validation of flag provenance fields against the shared provenance rules.
import { checkFlagProvenance, type FlagProvenanceEntry } from '@mbrg/shared';

export type FlagProvenanceFields = Omit<FlagProvenanceEntry, 'slot' | 'cellSha256'>;

const ZERO_SHA256 = '0'.repeat(64);
const DESCRIPTOR = { file: 'flags.png', width: 64, height: 42, columns: 1, count: 1, sha256: ZERO_SHA256 } as const;

/** Whether these fields plus a cell digest would pass the server's provenance check (shared rules, no copy). */
export function checkFlagProvenanceFields(fields: FlagProvenanceFields, cellSha256: string): boolean {
  const result = checkFlagProvenance(
    { atlasSha256: ZERO_SHA256, flags: [{ slot: 0, cellSha256, ...fields }] },
    { descriptor: DESCRIPTOR, cellSha256: [cellSha256], isCatalogueFlag: () => false },
  );
  return result.ok;
}
