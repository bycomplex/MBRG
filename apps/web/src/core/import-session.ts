// Spec 052 FR-961: one job at a time, each in a fresh worker that is ended when it answers or is cancelled, so nothing of a
// cancelled or finished job is left running. Pure: the worker is given by the caller.
import type { JobMessage, JobResults, JobStage, WorkerRequest } from './import-messages';

/** The part of a worker the session uses. */
export interface JobPort {
  post(request: WorkerRequest): void;
  /** `onFault` is called when the worker cannot start, crashes or sends what cannot be read. */
  listen(onMessage: (message: JobMessage) => void, onFault: () => void): void;
  end(): void;
}

export interface ImportSession {
  run<J extends WorkerRequest['job']>(request: Extract<WorkerRequest, { job: J }>, onStage?: (stage: JobStage) => void): Promise<JobResults[J]>;
  /** Ends the running job, if any: its promise gives `cancelled` and no more stages arrive. */
  cancel(): void;
  running(): boolean;
}

export function createImportSession(spawn: () => JobPort): ImportSession {
  let current: (() => void) | undefined;
  return {
    run<J extends WorkerRequest['job']>(request: Extract<WorkerRequest, { job: J }>, onStage?: (stage: JobStage) => void): Promise<JobResults[J]> {
      if (current !== undefined) return Promise.resolve({ ok: false, problem: 'busy' } as JobResults[J]);
      return new Promise<JobResults[J]>((resolve) => {
        let port: JobPort | undefined;
        let over = false;
        const settle = (result: JobResults[J]): void => {
          if (over) return;
          over = true;
          current = undefined;
          port?.end();
          resolve(result);
        };
        const fault = (): void => settle({ ok: false, problem: 'worker-failed' } as JobResults[J]);
        current = () => settle({ ok: false, problem: 'cancelled' } as JobResults[J]);
        try {
          port = spawn();
          port.listen(
            (message) => {
              if (over) return;
              if (message.type === 'stage') onStage?.(message.stage);
              else settle(message.result as JobResults[J]);
            },
            fault,
          );
          port.post(request);
        } catch {
          fault();
        }
      });
    },
    cancel: () => current?.(),
    running: () => current !== undefined,
  };
}
