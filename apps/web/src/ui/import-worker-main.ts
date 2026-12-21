// Spec 052 FR-961: the entry of the import worker. One request, its stages and its result.
import { runJob } from '../core/import-engine';
import type { JobMessage, JobRequest } from '../core/import-messages';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<JobRequest>) => void) | null;
  postMessage(message: JobMessage, transfer: ArrayBuffer[]): void;
};

scope.onmessage = (event) => {
  void runJob(event.data, (message, transfer) => scope.postMessage(message, transfer ?? []));
};
