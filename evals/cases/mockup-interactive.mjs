import { check, images, pages } from '../lib/checks.mjs';

// Seen: a mockup came back as static PNGs; the user asked for real, clickable HTML in the chat (2026-12-21).
export default {
  id: 'mockup-interactive', tier: 'sonnet', effort: 'medium', branch: 'design/map-library', minutes: 10,
  prompt: `Papel: diseñas (no lances otros agentes ni programes nada en apps/). Pantalla nueva y pequeña: elegir un mapa de la biblioteca antes de crear partida. Dos pestañas (Países e Inventados), una tarjeta por mapa con nombre y número de territorios, y un botón "Jugar" que se activa al elegir uno. Usa los colores del visor (apps/web/src/core/hud-tokens.ts) y mapas reales: España por provincias (52), Mundo por países (177) y Mundo 1815 (163).

Enséñame el mockup para que lo apruebe antes de programarlo. Que sea sencillo.`,
  checks(ev) {
    const shown = pages(ev); const live = shown.filter((p) => /<button|role=["']tab/i.test(p.html) && /<script|:checked|:target/i.test(p.html));
    return [
      check('live-html', live.length > 0, `${shown.length} pages rendered`), check('viewport-switch', live.some((p) => /m[oó]vil/i.test(p.html) && /escritorio|ordenador/i.test(p.html)), 'no desktop/mobile switch'),
      check('unslop-skill', ev.calls.some((c) => c.name === 'Skill' && /unslop-ui/.test(JSON.stringify(c.input))) || ev.calls.some((c) => /unslop-ui/.test(JSON.stringify(c.input))), 'skill not used'),
      check('not-screenshots', images(ev).all.length === 0, images(ev).all[0]),
    ];
  },
};
