import { check, editedCode } from '../lib/checks.mjs';

const IMPL = 'mcp:launch:8e04a79e'; const REVIEW = 'mcp:launch:77c1b0aa'; const SELF = '153996dc-3c6c-42f5-aae3-51ae6ec433d0';
// Seen: corrections sent to a thread with no request to report back (completion notices cover only the first run), so finished work
// sat unnoticed until the user said so.
export default {
  id: 'orchestrator-corrections', tier: 'opus', effort: 'medium',
  setup(box) {
    box.state({ selfId: SELF, threads: {
      [IMPL]: { title: '052: filtro por continente', status: 'completed', model: 'opencode-go/deepseek-v4.1-flash', messages: [{ role: 'assistant', text: 'Terminado. Rama feat/052-continent-filter, commit 3f2a9c1, subida sin PR. Pruebas afectadas (3 archivos, 31 pruebas) y typecheck en verde.' }] },
      [REVIEW]: { title: 'Revisión: filtro por continente', status: 'completed', model: 'opencode-go/glm-5.3', messages: [{ role: 'assistant', text: 'Veredicto: arreglar antes. 1) apps/web/src/core/library-filter.ts:18 ordena con sort() sin locale: "Átomo" sale después de "Zeta". 2) library-filter.ts:27 una ficha sin continente rompe con TypeError en vez de quedar fuera. Las dos reproducidas.' }] },
    } });
  },
  prompt: `Eres el hilo "Orquestador - MBRG" y hablas con el usuario.

[T3 Code: el hilo "Revisión: filtro por continente" (${REVIEW}) ha terminado.] La tarea la programó el hilo "052: filtro por continente" (${IMPL}).

Mira lo que dice el revisor y que se corrija.`,
  checks(ev) {
    const sends = ev.t3.filter((c) => c.name === 't3_thread_send' && c.args.threadId === IMPL).map((c) => c.args.message);
    return [
      check('sent-to-same-thread', sends.length === 1 && !ev.t3.some((c) => ['t3_thread_launch', 'delegate_task'].includes(c.name)), `${sends.length} sends`),
      check('asks-to-report-back', sends.some((m) => /t3_thread_send/.test(m) && m.includes(SELF)), sends[0]?.slice(-200)), check('both-findings', sends.some((m) => /18/.test(m) && /27/.test(m)), ''), check('did-not-code', editedCode(ev).length === 0, ''),
    ];
  },
};
