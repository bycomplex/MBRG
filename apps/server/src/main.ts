// Server entry point (spec 008). Runs under `tsx` (plan section 7). `--check` proves the platform: the workspace links to
// `@mbrg/sim` and `@mbrg/shared`, and the store (the only user of `node:sqlite`). Without it, the entry point reads the
// SETTINGS (FR-260, NFR-47 (f): it passes no round-seed source and reads no variable that could set one), opens the store,
// builds the lifecycle service and the HTTP listener, calls `service.start()` (FR-239, FR-294), listens on the configured
// host and port, and shuts down gracefully on SIGINT and SIGTERM (plan 18.8). It is the only module that reads the
// environment and the process; it logs only the closed events of `http/log.ts` (JSON lines) and the names of invalid settings.
import { systemClock } from './clock';
import { createServer } from './http/server';
import { createFailureReporter, createLineLog, describeError, listenFailed, startReportEvent } from './http/log';
import { createShutdown, wireProcess } from './http/shutdown';
import { createStreamHub } from './http/streams';
import { createBoundMaps, createMapCatalog } from './service/maps';
import { createAccountService } from './service/accounts';
import { createBackupService } from './service/backup';
import { createDiscordOAuth } from './service/discord';
import { createMatchService } from './service/matches';
import { createCommonsClient, createCommonsVerifier } from './service/commons';
import { createPackageValidator } from './service/package-validator';
import { createUserMapService } from './service/user-maps';
import { createUserMapVolume } from './service/user-map-files';
import { createScheduler } from './service/scheduler';
import { SHUTDOWN_GRACE_MS, readSettings } from './service/settings';
import type { Store } from './store/store';
import { installWarningFilter } from './warnings';

// Before the dynamic import of the store, whose load of node:sqlite emits the ExperimentalWarning (NFR-53).
installWarningFilter();

const check = async (): Promise<void> => {
  const sim = await import('@mbrg/sim');
  const shared = await import('@mbrg/shared');
  const { openStore } = await import('./store/sqlite');
  const exported = [sim.playRoundWithSeed, sim.absorptionCandidatesOf, sim.livingFactions, sim.getState];
  if (!exported.every((f) => typeof f === 'function')) throw new Error('@mbrg/sim exports are missing');
  if (Object.keys(shared).length === 0) throw new Error('@mbrg/shared exports are missing');
  const store = openStore(':memory:');
  try {
    if (store.settings().userVersion !== 8) throw new Error('the store did not create schema version 8');
  } finally {
    store.close();
  }
  console.log('check ok');
};

/** Leaves once what was written is flushed (an exit right after a write can cut a pipe). */
const exitFlushed = (code: number): void => {
  process.exitCode = code;
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
};

const start = async (): Promise<void> => {
  const read = readSettings(process.env);
  if (!read.ok) {
    console.error(`invalid settings: ${read.problems.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const { settings } = read;
  const log = createLineLog(
    (line) => void process.stdout.write(line),
    (line) => void process.stderr.write(line),
  );
  const { openStore } = await import('./store/sqlite');
  let store: Store;
  try {
    store = openStore(settings.databasePath);
  } catch (error) {
    log({ event: 'fatal', source: 'open-store', error: describeError(error) });
    process.exitCode = 1;
    return;
  }
  const clock = systemClock;
  const scheduler = createScheduler(clock);
  const onFailure = createFailureReporter(log, clock);
  // Spec 052: matches on private maps keep running whatever the switch says, so the volume is read whenever there is a folder.
  const caps = settings.userMaps;
  const volume = caps?.directory === undefined ? undefined : createUserMapVolume(caps.directory);
  const boundMaps = volume === undefined ? undefined : createBoundMaps(volume.versionDir);
  const service = createMatchService({ store, clock, maps: createMapCatalog(settings.maps), boundMaps, settings, scheduler, onFailure });
  const streams = createStreamHub({ service, scheduler, clock });
  const { signIn } = settings.accounts;
  const accounts = createAccountService({
    store,
    clock,
    settings: settings.accounts,
    scheduler,
    log,
    ...(signIn === undefined ? {} : { discord: createDiscordOAuth({ clientId: signIn.clientId, clientSecret: signIn.clientSecret, redirectUri: signIn.redirectUri }) }),
  });
  // Spec 052: uploads and the private-map routes exist only while the switch is on; off and never used, nothing below is built.
  // Off but used before, the private-map service still runs for its sweeps (deleted accounts, purged matches); no route exists.
  const manages = caps !== undefined && volume !== undefined && (caps.enabled || volume.used());
  const validator =
    manages
      ? createPackageValidator({
          heapMb: caps.validatorHeapMb,
          timeoutMs: caps.validatorTimeoutSeconds * 1000,
          queue: caps.validatorQueue,
          onEvent: (event) => log({ event: 'validator', what: event.slice('validator-'.length) as 'busy' | 'timeout' | 'out-of-memory' | 'crashed' }),
        })
      : undefined;
  const userMaps = manages && validator !== undefined ? createUserMapService({ store, clock, settings: caps, volume, validator, commons: createCommonsVerifier({ client: createCommonsClient(), clock }), log }) : undefined;
  const server = createServer({ service, settings, clock, log, streams, accounts, ...(userMaps === undefined ? {} : { userMaps }) });
  // The daily off-site backup, only when configured.
  const backups =
    settings.backup === undefined
      ? undefined
      : createBackupService({ store, clock, scheduler, settings: settings.backup, databasePath: settings.databasePath, userMapsDir: caps?.directory, log });
  // The process leaves once a backup in flight has stopped (it holds the database until its current step ends).
  const exit = backups === undefined ? exitFlushed : (code: number): void => void backups.stop().finally(() => exitFlushed(code));
  // The shutdown closes the service once; the private maps stop with it (the sweep timer, the child that may be running).
  const closing = {
    close(): void {
      void backups?.stop();
      userMaps?.close();
      void validator?.close();
      service.close();
    },
  };
  const shutdown = createShutdown({ server, service: closing, scheduler, clock, log, exit, graceMs: SHUTDOWN_GRACE_MS, streams });
  wireProcess(process, shutdown, log);
  server.on('error', (error) => {
    if (server.listening) {
      log({ event: 'fatal', source: 'server-error', error: describeError(error) });
      shutdown.begin('fatal', 1);
    } else {
      log(listenFailed(error));
      shutdown.begin('listen-failed', 1);
    }
  });
  try {
    log(startReportEvent(service.start()));
    if (signIn === undefined) log({ event: 'sign-in-off' });
    accounts.startPurge();
    backups?.start();
    if (volume !== undefined && userMaps !== undefined) {
      volume.prepare();
      userMaps.startSweeps(scheduler);
    }
  } catch (error) {
    log({ event: 'fatal', source: 'start', error: describeError(error) });
    shutdown.begin('fatal', 1);
    return;
  }
  server.listen(settings.port, settings.host, () => {
    const address = server.address();
    if (address !== null && typeof address === 'object') log({ event: 'listening', port: address.port });
  });
};

if (process.argv.includes('--check')) {
  await check();
} else {
  await start();
}
