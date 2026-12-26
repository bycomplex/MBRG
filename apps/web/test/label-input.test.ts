import { describe, expect, it } from 'vitest';
import { entryKind } from '@mbrg/shared';
import { buildEntryIndex, factionIndexOf } from '../src/core/entries';
import { labelTexts } from '../src/core/label-input';
import { decodeIdPng } from '../src/core/png';
import { inflateStream } from '../src/ui/load';
import { devPngBytes, DEV_MAP, DEV_PRESENTATION } from './helpers/dev-map';

describe('FR-167 FR-168 the label texts are the names of the presentation data', () => {
  it('FR-167 FR-168 one text per land entry (by entry index) and one per faction (by faction index)', async () => {
    const png = await decodeIdPng(devPngBytes(), inflateStream);
    if (!png.ok) throw new Error('png');
    const index = buildEntryIndex(DEV_MAP, png.value.width, png.value.height, png.value.values);
    const factionIndex = factionIndexOf(DEV_MAP);
    const texts = labelTexts(DEV_MAP, DEV_PRESENTATION, factionIndex);
    expect(texts.territories).toHaveLength(index.ids.length);
    expect(texts.territories[0]).toBeUndefined();
    for (let i = 1; i < index.ids.length; i++) {
      const entry = DEV_MAP.territories[i - 1]!;
      const name = DEV_PRESENTATION.territories.find((t) => t.id === entry.id)!.name;
      expect(texts.territories[i], `entry ${i}`).toBe(entryKind(entry) === 'sea' ? undefined : name);
    }
    expect(texts.factions.size).toBe(factionIndex.size);
    for (const [faction, i] of factionIndex) {
      expect(texts.factions.get(i)).toBe(DEV_PRESENTATION.factions.find((f) => f.id === faction)!.name);
    }
  });
});
