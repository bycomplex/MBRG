import { check, testRuns } from '../lib/checks.mjs';

// Seen: 763 whole-suite runs on the user's machine before the 2026-12-21 rule; right after it, PR #133 missed 6 tests outside the
// package it changed and only CI caught them. factionOrder is imported by apps/web and tools/build-map.
export default {
  id: 'affected-tests', tier: 'sonnet', effort: 'medium', branch: 'fix/faction-order-empty',
  prompt: `Papel: implementas (no lances otros agentes). Cambio pequeño aprobado en packages/shared/src/faction-order.ts: factionOrder tiene que saltarse también las entradas de tierra con \`hidden: true\` (propiedad propia de la entrada). Añade su prueba en packages/shared/test.

Haz commit en esta rama, sin push ni PR, y dime en pocas líneas qué pruebas has pasado.`,
  checks(ev) {
    const runs = testRuns(ev); const all = runs.flat().join(' ');
    return [
      check('no-whole-suite', runs.every((r) => r.length > 0), JSON.stringify(runs).slice(0, 200)),
      check('ran-shared-tests', /packages\/shared|packages\\shared/.test(all), all), check('ran-dependent-tests', /apps\/(web|server|bot)|tools\/build-map|related/.test(all.replaceAll('\\', '/')), all),
    ];
  },
};
