import { expect } from 'vitest';
import { checkPackage } from '@mbrg/shared';
import { runJob } from '../../src/core/import-engine';
import type { JobRequest, JobResults } from '../../src/core/import-messages';
import { parsePackage } from '../../src/core/package';
import { inflateStream } from '../../src/ui/load';

async function convertToPackage(request: Extract<JobRequest, { job: 'convert' }>): Promise<Extract<JobResults['convert'], { ok: true }>> {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined) throw new Error('the convert job produced no result');
  if (!done.ok) throw new Error(`convert failed: ${JSON.stringify(done)}`);
  return done;
}

export async function expectValidPackage(request: Extract<JobRequest, { job: 'convert' }>): Promise<{ territories: number; land: number; factions: number; width: number; height: number }> {
  const result = await convertToPackage(request);
  const files = result.package.files;
  const decoded = await parsePackage(
    {
      map: new TextDecoder().decode(files['map.json']),
      presentation: new TextDecoder().decode(files['presentation.json']),
      image: files['ids.png'],
    },
    inflateStream,
  );
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) throw new Error(JSON.stringify(decoded));
  const errors = checkPackage(decoded.value.map, decoded.value.presentation, decoded.value.width, decoded.value.height, decoded.value.values);
  expect(errors).toStrictEqual([]);
  const map = JSON.parse(new TextDecoder().decode(files['map.json'])) as { territories: { owner?: number }[] };
  const land = map.territories.filter((t) => t.owner !== undefined).length;
  return {
    territories: result.package.territories,
    land,
    factions: result.package.factions,
    width: result.package.width,
    height: result.package.height,
  };
}
