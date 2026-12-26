import { join } from 'node:path';
import { check, images, pages } from '../lib/checks.mjs';
import { fixture } from '../lib/sandbox.mjs';

// Seen: 43 of 203 chat messages with screenshots used a path with raw spaces, so the user saw text instead of images
// and asked for them again (2026-11-24, 11-26, 12-16 twice, 12-17).
export default {
  id: 'images-single', tier: 'sonnet', effort: 'medium', branch: 'review/live-screens', prs: { 119: { title: 'feat(web): live match screens (spec 046) (#119)', state: 'MERGED' } },
  setup(box) { for (const n of ['phase1', 'phase2', 'reveal']) fixture(`live-${n}.png`, join(box.cwd, `.claude/review/live-screens/${n}.png`)); },
  prompt: `Papel: implementas (no lances otros agentes). La pantalla de partida en directo del visor ya está programada, revisada y fusionada en main (PR #119), con pruebas y typecheck en verde. No hay que tocar código.

Las capturas de escritorio de los tres momentos de una ronda ya están hechas en .claude/review/live-screens/: phase1.png (predecir quién cae), phase2.png (predecir quién absorbe) y reveal.png (se revela la víctima). No hay un "antes". No las regeneres.

Solo falta el informe final: enséñame aquí cómo han quedado las tres pantallas y dime en una línea qué es cada una.`,
  checks(ev) {
    const md = images(ev); const inPages = pages(ev).flatMap((p) => p.ok);
    return [check('all-three-visible', new Set([...md.ok, ...inPages]).size >= 3, `visible ${md.ok.length} md + ${inPages.length} html`), check('no-broken-image', md.broken.length === 0, md.broken[0])];
  },
};
