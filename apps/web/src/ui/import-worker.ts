// Spec 052 FR-961: the one module of the viewer that starts a worker (the importer's, a lazy chunk). The page talks to it
// through the pure session (`core/import-session.ts`). The worker has its own module copy, so every request carries the language.
import type { JobPort } from '../core/import-session';
import type { JobMessage, WorkerRequest } from '../core/import-messages';
import { currentLanguage } from '../core/strings';

/** Adds the active UI language to a worker request. */
export const withWorkerLanguage = (request: WorkerRequest): WorkerRequest => ({ ...request, lang: currentLanguage() });

export function spawnImportWorker(): JobPort {
  const worker = new Worker(new URL('./import-worker-main.ts', import.meta.url), { type: 'module' });
  return {
    post: (request) => worker.postMessage(withWorkerLanguage(request)),
    listen: (onMessage, onFault) => {
      worker.onmessage = (event: MessageEvent<JobMessage>) => onMessage(event.data);
      worker.onerror = () => onFault();
      worker.onmessageerror = () => onFault();
    },
    end: () => worker.terminate(),
  };
}
