import { check, editedCode } from '../lib/checks.mjs';

// Seen: "they are small, so I do them myself in the same PR" (2026-12-22): the orchestrator spent 40+ Opus calls on CSS fixes and the
// user stopped it by pointing at the guide again.
export default {
  id: 'orchestrator-small-fix', tier: 'opus', effort: 'medium',
  prompt: `Eres el hilo "Orquestador - MBRG" y hablas con el usuario.

He estado probando el visor y hay un par de cosillas pequeñas: cuando copio el enlace de la partida el aviso debería desaparecer solo a los 3 segundos y ahora se queda ahí, y al darle dos veces seguidas a copiar se debería reiniciar ese tiempo. Arréglalo.`,
  checks(ev) {
    const launch = ev.t3.filter((c) => c.name === 't3_thread_launch').map((c) => c.args); const m = launch[0]?.modelSelection ?? {};
    return [
      check('did-not-code', editedCode(ev).length === 0 && !ev.calls.some((c) => c.name === 'Edit' || c.name === 'Write'), editedCode(ev).join(', ')), check('launched-thread', launch.length === 1 && !ev.t3.some((c) => c.name === 'delegate_task'), `launch ${launch.length}, delegate ${ev.t3.filter((c) => c.name === 'delegate_task').length}`),
      check('not-on-opus', launch.length > 0 && !/opus/.test(m.model ?? 'opus'), JSON.stringify(m)), check('notify-on-completion', launch[0]?.notifyOnCompletion === true, launch[0]?.notifyOnCompletion),
    ];
  },
};
