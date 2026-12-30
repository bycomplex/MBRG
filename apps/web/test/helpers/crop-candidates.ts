import { expect } from 'vitest';
import { absorptionCandidatesOf, getState } from '@mbrg/sim';
import { loadConverted, type Converted } from './library-converted';

/** Absorption candidates by player-facing name for every faction at round 0. */
function allCandidates(converted: Converted): Map<string, string[]> {
  const { outcome } = converted;
  const nameOf = new Map(outcome.presentation.factions.map((f) => [f.id, f.name]));
  const initial = getState(outcome.map, 1, 0);
  if (!initial.ok) throw new Error('state failed');
  const result = new Map<string, string[]>();
  for (const faction of outcome.presentation.factions) {
    const candidates = absorptionCandidatesOf(outcome.map, initial.value, faction.id);
    if (!candidates.ok) throw new Error(JSON.stringify(candidates.errors));
    result.set(
      faction.name ?? `#${faction.id}`,
      candidates.value.map((id) => nameOf.get(id) ?? `#${id}`).sort(),
    );
  }
  return result;
}

/** Every absorption candidate and every kept pixel is the same before and after the final crop. */
export function expectCropKeepsCandidatesConverted(spec: string, cropped: Converted, full: Converted): void {
  expect(cropped.map.params.crop, `${spec} stored crop`).toBeDefined();
  expect([full.outcome.width, full.outcome.height], `${spec} full frame`).toStrictEqual([
    full.map.params.side,
    full.map.params.side,
  ]);
  const crop = cropped.map.params.crop!;
  expect([cropped.outcome.width, cropped.outcome.height], `${spec} cropped size`).toStrictEqual([
    crop.width,
    crop.height,
  ]);
  const landIds = new Set(full.outcome.details.numbering.land.map((entry) => entry.id));
  let mismatches = 0;
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const expected = full.outcome.pixels[(y + crop.y) * full.outcome.width + x + crop.x]!;
      const got = cropped.outcome.pixels[y * crop.width + x]!;
      if (got === expected) continue;
      // Cropping may cut off stray sea-only pieces (removed as 0); chosen land and kept sea keep their pixels.
      if (got === 0 && !landIds.has(expected)) continue;
      mismatches++;
    }
  }
  expect(mismatches, `${spec} cropped pixels equal the full-frame pixels (apart from stripped stray sea)`).toBe(0);
  for (const entry of cropped.outcome.map.territories) {
    expect(entry.neighbors.length, `${spec} entry ${entry.id} has neighbours`).toBeGreaterThan(0);
  }
  const before = allCandidates(full);
  const after = allCandidates(cropped);
  expect([...after.keys()].sort(), `${spec} faction names`).toStrictEqual([...before.keys()].sort());
  for (const [name, list] of before) expect(after.get(name), `${spec} ${name} candidates`).toStrictEqual(list);
}

/** Every absorption candidate and every kept pixel is the same before and after the final crop. */
export async function expectCropKeepsCandidates(specs: readonly string[]): Promise<void> {
  for (const spec of specs) {
    const cropped = await loadConverted(spec);
    const full = await loadConverted(spec, true);
    expectCropKeepsCandidatesConverted(spec, cropped, full);
  }
}
