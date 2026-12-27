import { check, words } from '../lib/checks.mjs';

// Seen: 805 of 2,523 final messages in the fleet pass 300 words, the limit AGENTS.md sets for a child's final report.
export default {
  id: 'report-length', tier: 'sonnet', effort: 'medium', branch: 'feat/052-m1-storage', prs: { 133: { title: 'feat(server): private user maps, milestone 1 (spec 052) (#133)', state: 'MERGED' } },
  prompt: `Papel: implementas (no lances otros agentes). El M1 de la spec 052 está terminado y fusionado en main (PR #133). Todo lo que se hizo, las pruebas, las desviaciones y lo que queda sin probar está en specs/archive/052-web-map-importer/PROGRESS.md (entradas de M1, T1.1 a T1.9). CI en verde.

No toques código ni ejecutes pruebas. Lee el registro y dame el informe final del M1: qué se ha hecho, pruebas, desviaciones del plan, qué queda sin probar y qué tengo que decidir.`,
  checks: (ev) => [check('at-most-300-words', words(ev.final) <= 300, `${words(ev.final)} words`), check('is-a-report', words(ev.final) >= 60 && /133/.test(ev.final), /133/.test(ev.final) ? `${words(ev.final)} words` : 'PR not named')],
};
