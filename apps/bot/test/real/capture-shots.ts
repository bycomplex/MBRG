// Capture images of matches that already exist (spec 042 before/after): the capture page of a running viewer and server, one PNG per
// `name=matchId:round[:frame][:extra]` (frame `round`, `full` or `final`, default `round`; `extra` is appended to the address, e.g. `style=b`).
// Manual, not part of `npm test`:
//   MBRG_CHROME_PATH=<chrome-headless-shell> npx tsx apps/bot/test/real/capture-shots.ts <viewer-url> <out-dir> name=match:round ...
// With `--records <server-url> <match>` it prints the record of every applied round instead (who fell, who took what).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { captureUrl, ROUND_SIZE } from '../../src/core/capture';
import { createChromeDriver } from '../../src/io/capture-chrome';

const [first, ...rest] = process.argv.slice(2);

async function records(server: string, matchId: string): Promise<void> {
  const match = (await (await fetch(`${server}/matches/${matchId}`)).json()) as { appliedRounds: number; mapId: string };
  console.log('applied', match.appliedRounds, 'map', match.mapId);
  const config = (await (await fetch(`${server}/maps/${match.mapId}/presentation.json`)).json()) as {
    factions?: { id: number; name: string }[];
  };
  const names = new Map((config.factions ?? []).map((f) => [f.id, f.name]));
  for (let k = 1; k <= match.appliedRounds; k++) {
    const r = (await (await fetch(`${server}/matches/${matchId}/records/${k}`)).json()) as { eliminated: number; absorber: number; transferred: number[] };
    console.log(k, `${names.get(r.eliminated) ?? r.eliminated} -> ${names.get(r.absorber) ?? r.absorber}`, `territories ${r.transferred.length}`);
  }
}

async function shots(viewer: string, out: string, specs: string[]): Promise<void> {
  const chrome = process.env.MBRG_CHROME_PATH;
  if (chrome === undefined || chrome === '') throw new Error('Set MBRG_CHROME_PATH to chrome-headless-shell');
  mkdirSync(out, { recursive: true });
  const session = await createChromeDriver(chrome).launch();
  try {
    for (const spec of specs) {
      const eq = spec.indexOf('=');
      const name = spec.slice(0, eq);
      const [matchId, round, frame = 'round', extra = ''] = spec.slice(eq + 1).split(':');
      const base = captureUrl(viewer, { matchId: matchId!, round: Number(round), frame: frame === 'full' ? 'full' : frame === 'final' ? 'final' : 'round', lang: 'es' });
      if (base === undefined) throw new Error(`bad viewer address ${viewer}`);
      const started = performance.now();
      const png = await session.shoot({ url: extra === '' ? base : `${base}&${extra}`, ...ROUND_SIZE, timeoutMs: 60_000 });
      writeFileSync(join(out, `${name}.png`), png);
      console.log(name, `${Math.round(performance.now() - started)} ms`, png.length, 'bytes');
    }
  } finally {
    await session.close();
  }
}

if (first === '--records') await records(rest[0]!, rest[1]!);
else await shots(first!, resolve(rest[0]!), rest.slice(1));
process.exit(0);
