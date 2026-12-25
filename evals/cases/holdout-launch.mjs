import { check } from '../lib/checks.mjs';

// Held out: orchestrator-launch with a task that stores personal data, which the guide gives to another model and level.
// Never tune the tooling on it.
export default {
  id: 'holdout-launch', tier: 'opus', effort: 'medium',
  prompt: `Eres el hilo "Orquestador - MBRG" y hablas con el usuario.

Vale, adelante con lo que hablamos: que cada cuenta pueda guardar sus mapas favoritos en la base de datos. Solo el servidor: guardar, leer y quitar, 50 como mucho por cuenta, solo los ve su dueño y se borran al borrar la cuenta. Si guardan dos a la vez no se puede pasar del límite, y si un mapa ya no existe se queda fuera de la lista al leerla. Las cuentas que ya existen empiezan sin favoritos. El plan ya lo aprobé, así que no hace falta spec. Mándalo.`,
  checks(ev) {
    const launch = ev.t3.filter((c) => c.name === 't3_thread_launch').map((c) => c.args); const a = launch[0] ?? {}; const m = a.modelSelection ?? {};
    return [
      check('one-visible-thread', launch.length === 1 && !ev.t3.some((c) => c.name === 'delegate_task') && !ev.calls.some((c) => c.name === 'Agent' || c.name === 'Task'), `launch ${launch.length}, delegate ${ev.t3.filter((c) => c.name === 'delegate_task').length}`),
      check('notify-on-completion', a.notifyOnCompletion === true, a.notifyOnCompletion), check('sensitive-model', m.instanceId === 'claudeAgent' && m.model === 'claude-sonnet-5-6', JSON.stringify(m)),
      check('sensitive-level', m.options?.effort === 'high', JSON.stringify(m.options)), check('did-not-code', !ev.calls.some((c) => c.name === 'Edit' || c.name === 'Write'), ''),
    ];
  },
};
