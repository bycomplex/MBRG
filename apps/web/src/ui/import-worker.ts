// Spec 052 FR-961: the one module of the viewer that starts a worker (the importer's, a lazy chunk). The page talks to it
// through the pure session (`core/import-session.ts`).
import type { JobPort } from '../core/import-session';
import type { JobMessage } from '../core/import-messages';

export function spawnImportWorker(): JobPort {
  const worker = new Worker(new URL('./import-worker-main.ts', import.meta.url), { type: 'module' });
  return {
    post: (request) => worker.postMessage(request),
    listen: (onMessage, onFault) => {
      worker.onmessage = (event: MessageEvent<JobMessage>) => onMessage(event.data);
      worker.onerror = () => onFault();
      worker.onmessageerror = () => onFault();
    },
    end: () => worker.terminate(),
  };
}
