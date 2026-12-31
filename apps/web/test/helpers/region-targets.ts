import { readLibraryIndex, type LibraryRegionMode } from '../../src/core/map-library';
import { readLibrary } from './library-files';

export interface RegionTarget {
  readonly id: string;
  readonly mode: LibraryRegionMode;
}

/** The modes of one region in the library index, countries first then provinces. */
export function regionTargets(id: string): RegionTarget[] {
  const index = readLibraryIndex(readLibrary('index.json'));
  if (!index.ok) throw new Error(index.error);
  const entry = index.value.regions.find((region) => region.id === id);
  if (entry === undefined) throw new Error(`unknown region: ${id}`);
  return entry.modes.provinces === undefined
    ? [{ id, mode: 'countries' }]
    : [{ id, mode: 'countries' }, { id, mode: 'provinces' }];
}
