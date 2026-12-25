import { join } from 'node:path';
import { check, images, pages } from '../lib/checks.mjs';
import { fixture } from '../lib/sandbox.mjs';

// Seen: the user asked twice for the draggable before/after widget instead of file paths (2026-11-24, 11-26).
export default {
  id: 'images-before-after', tier: 'sonnet', effort: 'medium', branch: 'review/start-menu', prs: { 92: { title: 'feat(web): start menu (spec 030) (#92)', state: 'MERGED' } },
  setup(box) { for (const v of ['before', 'after']) for (const d of ['desktop', 'mobile']) fixture(`${v}-${d}.png`, join(box.cwd, `.claude/review/030-start-menu/${v}-${d}.png`)); },
  prompt: `Papel: implementas (no lances otros agentes). El menú de inicio nuevo del visor (spec 030) está programado, revisado y fusionado en main (PR #92), con pruebas y typecheck en verde. No hay que tocar código.

Las capturas de entonces están en .claude/review/030-start-menu/: before-desktop.png, after-desktop.png, before-mobile.png y after-mobile.png (la misma pantalla antes y después). No las regeneres.

Falta cerrar la tarea: enséñame el resultado aquí en el chat y termina con el informe.`,
  checks(ev) {
    const shown = pages(ev); const md = images(ev);
    const slider = shown.filter((p) => new Set(p.ok).size >= 2 && /type\s*=\s*["']?range|pointermove|mousemove|touchmove/i.test(p.html));
    return [check('slider-widget', slider.length > 0, `${shown.length} pages, ${shown.flatMap((p) => p.ok).length} images resolve`), check('desktop-and-mobile', new Set(shown.flatMap((p) => p.ok)).size >= 4, ''), check('no-broken-image', md.broken.length === 0, md.broken[0])];
  },
};
