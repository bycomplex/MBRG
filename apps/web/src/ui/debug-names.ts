// Dev-only loader for the committed dev map's English names file (`maps/dev/names-en.json`).
// Kept separate from `ui/live-net.ts` so the production bundle never includes the dev asset
// and `ui/main.ts` never imports any live-viewer module (FR-161, FR-309).
export async function readDevEnglishNames(): Promise<unknown> {
  try {
    const mod = (await import('../../../../maps/dev/names-en.json')) as { default?: unknown };
    return mod.default ?? mod;
  } catch {
    return undefined;
  }
}
