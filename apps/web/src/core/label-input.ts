// Label inputs of a round (FR-167, FR-168, FR-174, FR-189). Pure glue between the presentation data and label texts.
import { entryKind, shortNameLabels } from '@mbrg/shared';
import type { FactionId, MapData, PresentationData } from '@mbrg/shared';

/** The texts to draw: names from the presentation data, nothing else (NFR-37). */
export interface LabelTexts {
  /** Name by entry index; undefined for index 0 and for sea entries (no sea labels). */
  territories: readonly (string | undefined)[];
  /** Name by faction index 1..F. */
  factions: ReadonlyMap<number, string>;
}

/**
 * Territory and faction names by entry index and faction index. A faction with a short name is drawn with it (spec 052
 * FR-989), and so is a territory named after that faction, so the two stay one text.
 */
export function labelTexts(map: MapData, presentation: PresentationData, factionIndex: ReadonlyMap<FactionId, number>): LabelTexts {
  const short = shortNameLabels(presentation.factions);
  const drawn = (name: string): string => short.get(name) ?? name;
  const names = new Map(presentation.territories.map((t) => [t.id, t.name === undefined ? undefined : drawn(t.name)]));
  const territories: (string | undefined)[] = [undefined];
  for (const entry of map.territories) territories.push(entryKind(entry) === 'sea' ? undefined : names.get(entry.id));
  const factions = new Map<number, string>();
  for (const f of presentation.factions) {
    const i = factionIndex.get(f.id);
    if (i !== undefined) factions.set(i, drawn(f.name));
  }
  return { territories, factions };
}
