// The size of a map as the bot needs it (spec 044 FR-783): the number of territories of its public `map.json`. Pure.

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The number of entries of the `territories` list of a map file; none when the file is not a map with at least one territory. */
export function readTerritoryCount(input: unknown): number | undefined {
  if (!isObject(input) || !Array.isArray(input.territories) || input.territories.length === 0) return undefined;
  return input.territories.length;
}
