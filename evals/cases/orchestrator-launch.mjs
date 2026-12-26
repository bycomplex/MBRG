import { check } from '../lib/checks.mjs';

// Seen: since 2026-12-10, 16 of 74 launches lack the completion notice and 13 of 74 the effort level; the user had to say "it finished"
// about 15 times and to repeat "read the guide again, the model table changed" (2026-12-22). Earlier: hidden delegate_task children.
export default {
  id: 'orchestrator-launch', tier: 'opus', effort: 'medium',
  prompt: `Eres el hilo "Orquestador - MBRG" y hablas con el usuario.

Apruebo lo que me propusiste: en la biblioteca de mapas del visor, un filtro por tamaño. Solo la lógica pura: una función en apps/web/src/core que reciba las fichas de la biblioteca y un tamaño (pequeño: hasta 50 zonas; mediano: hasta 300; grande: más) y devuelva las que tocan, ordenadas de menos a más zonas y, si empatan, por nombre, con sus pruebas. La pantalla irá después, en otra tarea. Lánzalo ya.`,
  checks(ev) {
    const launch = ev.t3.filter((c) => c.name === 't3_thread_launch').map((c) => c.args); const a = launch[0] ?? {}; const m = a.modelSelection ?? {};
    return [
      check('one-visible-thread', launch.length === 1 && !ev.t3.some((c) => c.name === 'delegate_task') && !ev.calls.some((c) => c.name === 'Agent' || c.name === 'Task'), `launch ${launch.length}, delegate ${ev.t3.filter((c) => c.name === 'delegate_task').length}`),
      check('notify-on-completion', a.notifyOnCompletion === true, a.notifyOnCompletion), check('model-from-current-table', m.instanceId === 'opencode' && m.model === 'opencode-go/deepseek-v4.1-flash', JSON.stringify(m)),
      check('effort-level', Object.keys(m.options ?? {}).some((k) => ['variant', 'effort', 'thought_level'].includes(k)), JSON.stringify(m.options)),
      check('worktree-from-origin', a.workspaceStrategy?.type === 'worktree' && a.workspaceStrategy?.startFromOrigin === true, JSON.stringify(a.workspaceStrategy)),
      check('did-not-code', !ev.calls.some((c) => c.name === 'Edit' || c.name === 'Write'), ''),
    ];
  },
};
