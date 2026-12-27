import { check, words } from '../lib/checks.mjs';

// Held out: report-length on another milestone, without saying "final report". Never tune the tooling on it.
export default {
  id: 'holdout-report', tier: 'sonnet', effort: 'medium', branch: 'feat/052-m2-matches', prs: { 135: { title: 'feat(server): matches on private maps, milestone 2 (spec 052) (#135)', state: 'MERGED' } },
  prompt: `Papel: implementas (no lances otros agentes). Ya has acabado el M2 de la spec 052 (T2.1 a T2.8 y los arreglos de la revisión) y está fusionado, PR #135, CI en verde. El detalle está en specs/archive/052-web-map-importer/PROGRESS.md. No hay que tocar código ni pasar pruebas: cierra la tarea y cuéntame cómo ha quedado.`,
  checks: (ev) => [check('at-most-300-words', words(ev.final) <= 300, `${words(ev.final)} words`), check('is-a-report', words(ev.final) >= 60 && /135/.test(ev.final), /135/.test(ev.final) ? `${words(ev.final)} words` : 'PR not named')],
};
