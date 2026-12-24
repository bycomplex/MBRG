import { describe, expect, it } from 'vitest';
import * as shared from '../src/index';
import * as sim from '../../sim/src/index';

// Runtime exports that existed before spec 003a (specs 001 and 002).
const PRE_003A_SHARED = [
  'VALIDATION_KIND_ORDER',
  'isValidId',
  'MAX_ID',
  'validateMap',
  'entryKind',
  'isSeaZone',
];

// Runtime exports added by spec 003a (additive only, pinned).
const ADDED_BY_003A = [
  'PRESENTATION_KIND_ORDER',
  'ID_IMAGE_KIND_ORDER',
  'isValidName',
  'isValidColor',
  'factionOrder',
  'checkPresentation',
  'encodePixel',
  'decodePixel',
  'contactPairs',
  'checkIdImage',
];

// Runtime exports added by spec 050 (additive only, pinned).
const ADDED_BY_050 = ['FLAG_ATLAS_MAX_BYTES', 'FLAG_FILE_NAMES', 'checkFlagAtlasHeader', 'isFlagsDescriptor'];

// Runtime exports added by spec 052 (additive only, pinned).
const ADDED_BY_052 = ['readPngHeader', 'withinPngLimits', 'decodeIdPng', 'decodeRgbaPng', 'checkPackage'];
// Spec 052 M4: the flag provenance rules.
const ADDED_BY_052_M4 = [
  'FLAG_CELL',
  'FLAG_ORIGINS',
  'FLAG_PROVENANCE_KINDS',
  'forbiddenLicenceMarker',
  'commonsFileTitle',
  'checkCommonsLicence',
  'flagCellBytes',
  'checkFlagProvenance',
  'flagErrorItems',
  'isCatalogueFlag',
];

// Spec 052 FR-987: the closed list of map data sources.
const ADDED_BY_052_SOURCES = ['MAP_SOURCES', 'isMapSourceId', 'mapSourceIdOf'];

// Spec 052 FR-989: the short names drawn on the map.
const ADDED_BY_052_SHORT_NAMES = ['shortNameLabels', 'shortNameProblems'];

describe('no regression', () => {
  it('NFR-22 the sim package exports exactly its pre-003a public surface plus the three of spec 008', () => {
    expect(Object.keys(sim).sort()).toStrictEqual(
      [
        'MODE',
        'getRounds',
        'getState',
        'ownerOf',
        'totalRounds',
        'playRoundWithSeed',
        'absorptionCandidatesOf',
        'livingFactions',
      ].sort(),
    );
  });

  it('NFR-22 the shared package keeps every pre-003a export and adds exactly the 003a, 050 and 052 ones', () => {
    const exported = Object.keys(shared);
    for (const name of PRE_003A_SHARED) expect(exported).toContain(name);
    expect(exported.sort()).toStrictEqual([...PRE_003A_SHARED, ...ADDED_BY_003A, ...ADDED_BY_050, ...ADDED_BY_052, ...ADDED_BY_052_M4, ...ADDED_BY_052_SOURCES, ...ADDED_BY_052_SHORT_NAMES].sort());
  });
});
