// Spec 052 FR-961, FR-978: the entry of the import worker. One request, its stages and its result (or the flag atlas job).
import { runJob } from '../core/import-engine';
import type { JobMessage, WorkerRequest } from '../core/import-messages';
import { setLanguage } from '../core/strings';
import { runFlagAtlasJob } from './flag-atlas-pack';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: JobMessage, transfer: ArrayBuffer[]): void;
};

scope.onmessage = (event) => {
  const request = event.data;
  if (request.lang === 'es' || request.lang === 'en') setLanguage(request.lang);
  const post = (message: JobMessage, transfer?: ArrayBuffer[]): void => scope.postMessage(message, transfer ?? []);
  if (request.job === 'flag-atlas') void runFlagAtlasJob(request, post);
  else void runJob(request, post);
};
