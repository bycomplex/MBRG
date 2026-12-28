// Lazy-loaded entry for the browser map importer wizard (spec 052 M3, FR-957..FR-962).
// Dynamically imported from ui/entry.ts only when the address asks for `?import`, keeping `@mbrg/build-map` out of first load.
import { signInHref } from '../core/account';
import { layoutFor } from '../core/hud-layout';
import { cssVariables } from '../core/hud-tokens';
import { curationJson, emptyImportState, type ImportState } from '../core/import-curation';
import type { PreparedMap } from '../core/import-messages';
import { jobFailureItems } from '../core/import-errors';
import { autoAssignColors, prepareState } from '../core/import-prepare';
import { createImportSession } from '../core/import-session';
import { STRINGS } from '../core/strings';
import type { SourceSummary } from '@mbrg/build-map/importer';
import { mountAccount } from './account-control';
import { interceptBackLink, leaveImportForMaps, wireBackLink } from './back-nav';
import { ACCOUNT_CSS } from './account-style';
import { mountImportConvert } from './import-convert';
import type { PreparedFlagEntry } from './import-flags';
import { mountImportForm } from './import-form';
import { mountImportLibrary, type LibraryAdvancedHandoff } from './import-library';
import { setImportWorkDirty } from './import-work';
import { IMPORT_LIBRARY_CSS } from './import-library-style';
import { mountImportPrepare } from './import-prepare';
import { IMPORT_CSS } from './import-style';
import { spawnImportWorker } from './import-worker';
import { LANDING_CSS } from './landing-style';
import { mountLanguageSelector } from './language-selector';
import { pageServerOrigin } from './live-config';
import { PANEL_CSS } from './live-panel-style';
import { playNets } from './play-main';
import { button, h } from './play-dom';

function installImportStyles(): void {
  if (document.getElementById('hud-style') === null) {
    const hud = document.createElement('style');
    hud.id = 'hud-style';
    hud.textContent = cssVariables() + PANEL_CSS;
    document.head.append(hud);
  }
  if (document.getElementById('landing-style') === null) {
    const style = document.createElement('style');
    style.id = 'landing-style';
    style.textContent = LANDING_CSS + ACCOUNT_CSS;
    document.head.append(style);
  }
  if (document.getElementById('import-style') === null) {
    const style = document.createElement('style');
    style.id = 'import-style';
    style.textContent = IMPORT_CSS + IMPORT_LIBRARY_CSS;
    document.head.append(style);
  }
}

export function showImport(reimportMapId?: string): void {
  const canvas = document.getElementById('map');
  const labels = document.getElementById('labels');
  if (canvas !== null) canvas.style.display = 'none';
  if (labels !== null) labels.style.display = 'none';
  const panel = document.getElementById('panel');
  if (panel === null) return;

  installImportStyles();
  setImportWorkDirty(false);
  const titleText = reimportMapId !== undefined ? STRINGS.importReimportTitle : STRINGS.importTitle;
  document.title = `${titleText} - ${STRINGS.landingBrand}`;

  panel.replaceChildren();
  const root = h('div', 'hud', panel);
  root.dataset.state = 'start';
  root.dataset.layout = layoutFor(window.innerWidth);
  window.addEventListener('resize', () => {
    root.dataset.layout = layoutFor(window.innerWidth);
  });

  const stage = h('main', 'landing', root);
  h('div', 'landing-veil', stage).setAttribute('aria-hidden', 'true');

  const page = h('div', 'import-page', stage);
  const topbar = h('header', 'create-topbar', page);
  const topLeft = h('div', 'create-topbar-left', topbar);
  const backLink = h('a', 'create-back', topLeft) as HTMLAnchorElement;
  backLink.textContent = STRINGS.createBack;
  wireBackLink(backLink);
  let backAction: (() => void) | undefined;
  interceptBackLink(backLink, () => backAction);
  h('h1', 'create-heading', topLeft).textContent = titleText;

  const { net } = playNets();
  const base = pageServerOrigin();
  const topRight = h('div', 'lib-topbar-actions', topbar);
  const ownFileSlot = h('div', '', topRight);
  mountLanguageSelector(topRight, { mobileShort: true, dialogHost: root });
  mountAccount(topRight, { net, base, placement: 'inline' });

  const content = h('div', 'import-content', page);
  const session = createImportSession(spawnImportWorker);

  const renderGate = (message: string, action?: { label: string; href?: string; onClick?: () => void }): void => {
    ownFileSlot.replaceChildren();
    content.replaceChildren();
    const gate = h('div', 'import-gate', content);
    h('p', 'import-gate-text', gate).textContent = message;
    if (action !== undefined) {
      if (action.href !== undefined) {
        const link = h('a', 'hud-btn primary', gate) as HTMLAnchorElement;
        link.setAttribute('href', action.href);
        link.textContent = action.label;
      } else if (action.onClick !== undefined) {
        button(gate, action.label, action.onClick, 'hud-btn primary');
      }
    }
  };

  let file: File | undefined;
  let summary: SourceSummary | undefined;
  let state: ImportState = emptyImportState('', '');
  let flags: ReadonlyMap<string, PreparedFlagEntry> = new Map();
  let accountAuthor = '';
  let lockedMapName: string | undefined;
  let prepared: PreparedMap | undefined;
  // Set while the own-file guide handed off to the wizard: Volver on the form returns to it.
  let resumeLibrary: (() => void) | undefined;
  // Bumped when the form is left, so that a late "prepare" answer never brings the wizard back.
  let formGen = 0;

  const renderStepper = (active: 1 | 2 | 3): HTMLElement => {
    const nav = h('nav', 'import-steps', content);
    nav.setAttribute('aria-label', STRINGS.importStepsLabel);
    const items: [1 | 2 | 3, string, string][] = [
      [1, STRINGS.importStepNum1, STRINGS.importStep1],
      [2, STRINGS.importStepNum2, STRINGS.importStep2],
      [3, STRINGS.importStepNum3, STRINGS.importStep3],
    ];
    for (const [num, roman, label] of items) {
      const cls = num < active ? 'import-step is-done' : num === active ? 'import-step is-active' : 'import-step';
      const item = h('div', cls, nav);
      h('span', 'import-step-num', item).textContent = roman;
      h('span', '', item).textContent = label;
    }
    return nav;
  };

  const showStep3 = (): void => {
    if (file === undefined) {
      showStep1();
      return;
    }
    setImportWorkDirty(true);
    backAction = undefined;
    content.replaceChildren();
    renderStepper(3);
    mountImportConvert(content, {
      session,
      net,
      file,
      state,
      flags,
      reimportMapId,
      setBackAction: (action) => {
        backAction = action;
      },
      onBackForm: showStep1,
      onBackPrepare: showStep2,
      onUploaded: () => {
        setImportWorkDirty(false);
        leaveImportForMaps();
        window.history.replaceState(null, '', `${window.location.pathname}?maps=1`);
        void import('./my-maps').then((m) => m.showMyMaps());
      },
    });
  };

  const showStep2 = (): void => {
    if (prepared === undefined) {
      showStep1();
      return;
    }
    setImportWorkDirty(true);
    content.replaceChildren();
    renderStepper(2);
    backAction = mountImportPrepare(content, {
      prepared,
      initialState: state,
      initialFlags: flags,
      authorName: accountAuthor,
      onBack: (nextState, nextFlags) => {
        state = nextState;
        if (nextFlags !== undefined) flags = new Map(nextFlags);
        showStep1();
      },
      onConvert: (nextState, nextFlags) => {
        state = nextState;
        if (nextFlags !== undefined) flags = new Map(nextFlags);
        showStep3();
      },
    });
  };

  const showStep1 = (): void => {
    setImportWorkDirty(file !== undefined);
    ownFileSlot.replaceChildren();
    content.replaceChildren();
    renderStepper(1);
    const gen = ++formGen;
    const resume = resumeLibrary;
    backAction =
      resume === undefined
        ? undefined
        : () => {
            formGen++;
            if (session.running()) session.cancel();
            backAction = undefined;
            setImportWorkDirty(false);
            resume();
          };
    mountImportForm(content, {
      session,
      initial: { file, summary, state },
      lockedMapName,
      onDirty: () => setImportWorkDirty(true),
      onPrepare: async (data) => {
        setImportWorkDirty(true);
        const sameFile =
          file !== undefined &&
          (file === data.file ||
            (file.name === data.file.name && file.size === data.file.size && file.lastModified === data.file.lastModified));
        if (!sameFile) flags = new Map();
        file = data.file;
        summary = data.summary;
        state = data.state;
        const result = await session.run({
          job: 'prepare',
          file: data.file,
          name: data.file.name,
          curation: curationJson(data.state),
        });
        if (gen !== formGen) return undefined;
        if (!result.ok) {
          const items = jobFailureItems(result);
          return items.map((i) => `${i.title}: ${i.detail}`).join(' ');
        }
        prepared = result.prepared;
        const hydrated = prepareState(state, result.prepared);
        const validKeys = new Set(hydrated.factions.map((f) => f.key));
        const prunedFlags = new Map<string, PreparedFlagEntry>();
        for (const [k, v] of flags) {
          if (validKeys.has(k)) prunedFlags.set(k, v);
        }
        flags = prunedFlags;
        const needsColors = hydrated.factions.some((f) => f.color === undefined);
        state = needsColors ? autoAssignColors(hydrated) : hydrated;
        showStep2();
        return undefined;
      },
    });
  };

  let disposeLibrary: (() => void) | undefined;

  const showLibrary = (): void => {
    disposeLibrary?.();
    setImportWorkDirty(false);
    content.replaceChildren();
    const dispose = mountImportLibrary(content, {
      session,
      net,
      authBase: base,
      ownFileSlot,
      setBackAction: (action) => {
        backAction = action;
      },
      onOpenAdvanced: (handoff?: LibraryAdvancedHandoff, resume?: () => void) => {
        disposeLibrary?.();
        disposeLibrary = undefined;
        if (handoff !== undefined) {
          file = handoff.file;
          summary = handoff.summary;
          state = handoff.state;
          flags = new Map();
        }
        resumeLibrary =
          resume === undefined
            ? undefined
            : () => {
                disposeLibrary = dispose;
                ownFileSlot.replaceChildren();
                content.replaceChildren();
                resume();
              };
        showStep1();
      },
    });
    disposeLibrary = dispose;
  };

  const boot = (): void => {
    ownFileSlot.replaceChildren();
    content.replaceChildren();
    h('p', 'hud-note', content).textContent = STRINGS.createLoading;
    void net.config().then(async (cfg) => {
      if (!cfg.ok) {
        renderGate(STRINGS.createConfigFailed, { label: STRINGS.createRetry, onClick: boot });
        return;
      }
      if (!cfg.value.signIn || cfg.value.userMaps !== true) {
        renderGate(STRINGS.importUnavailable);
        return;
      }
      const me = await net.me();
      if (!me.ok || !me.value.signedIn) {
        const back = `${window.location.pathname}${window.location.search}`;
        renderGate(STRINGS.importNeedSignIn, { label: STRINGS.accountSignIn, href: signInHref(base, back) });
        return;
      }
      accountAuthor = me.value.name;
      if (reimportMapId !== undefined) {
        const list = await net.ownMaps();
        if (list.ok) {
          const existing = list.value.find((m) => m.id === reimportMapId);
          if (existing !== undefined) {
            lockedMapName = existing.name;
            state = { ...state, mapName: existing.name };
          }
        }
        showStep1();
        return;
      }
      showLibrary();
    });
  };

  boot();
}
