// The start menu landing of the single entry page (spec 010 FR-366, spec 030 FR-610..FR-616):
// anchored left console (Logo 1 SVG, FactionFall brand, pitch, match/spectator link input, match creation)
// over a deterministic rotating static mid-round atlas on the right. Debug tools exist in dev only.
import { layoutFor } from '../core/hud-layout';
import { cssVariables } from '../core/hud-tokens';
import { atlasCaption, nextVisitIndex, selectAtlasPlate } from '../core/landing-atlas';
import { matchAddress } from '../core/start-screen';
import type { StorageLike } from '../core/play-token';
import { STRINGS } from '../core/strings';
import { ACCOUNT_CSS } from './account-style';
import { mountAccount } from './account-control';
import { buildBrandLogo } from './brand-logo-svg';
import { resetNavTrail, wireBackLink } from './back-nav';
import { LANDING_CSS } from './landing-style';
import { mountLanguageSelector } from './language-selector';
import { PANEL_CSS } from './live-panel-style';
import { mountCreate } from './play-create';
import { pageServerOrigin } from './live-config';
import { enterCreated, playNets } from './play-main';
import { requestId } from './web-crypto';

function installLandingStyles(): void {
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
}

function el(tag: string, className: string, parent?: HTMLElement): HTMLElement {
  const node = document.createElement(tag);
  if (className !== '') node.className = className;
  parent?.append(node);
  return node;
}

const NOOP_STORAGE: StorageLike = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

function safeLocalStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function showStart(): void {
  const canvas = document.getElementById('map');
  const labels = document.getElementById('labels');
  if (canvas !== null) canvas.style.display = 'none';
  if (labels !== null) labels.style.display = 'none';
  const panel = document.getElementById('panel');
  if (panel === null) return;

  installLandingStyles();
  resetNavTrail();
  document.title = STRINGS.landingBrand;

  const storage = safeLocalStorage();
  const visit = nextVisitIndex(storage);
  const plate = selectAtlasPlate(visit);

  panel.replaceChildren();
  const root = el('div', 'hud', panel);
  root.dataset.state = 'start';
  root.dataset.layout = layoutFor(window.innerWidth);
  window.addEventListener('resize', () => {
    root.dataset.layout = layoutFor(window.innerWidth);
  });

  const stage = el('main', 'landing', root);
  const atlas = el('div', 'landing-atlas', stage);
  atlas.setAttribute('aria-hidden', 'true');
  atlas.dataset.plate = plate.id;
  atlas.style.backgroundImage = `url("${plate.assetUrl}")`;
  el('div', 'landing-veil', stage).setAttribute('aria-hidden', 'true');

  const shell = el('div', 'landing-shell', stage);
  const topUtils = el('div', 'landing-top-utils', shell);
  mountLanguageSelector(topUtils, { dialogHost: root });
  mountAccount(topUtils, { net: playNets().net, base: pageServerOrigin(), placement: 'inline' });

  // Anchored left console: brand lockup, pitch, match/spectator entry, create disclosure.
  const consoleBox = el('section', 'landing-console', shell);

  const brand = el('div', 'landing-brand', consoleBox);
  const logo = buildBrandLogo('landing-logo');
  brand.append(logo);
  const wordmark = el('div', 'landing-wordmark', brand);
  el('h1', 'landing-title', wordmark).textContent = STRINGS.landingBrand;
  el('div', 'landing-subtitle', wordmark).textContent = STRINGS.landingSubtitle;

  el('p', 'landing-pitch', consoleBox).textContent = STRINGS.landingPitch;

  // Unified console card (impeccable direction, spec 046): Join/Create tab bar, example placeholder, nested create room proposal.
  const entry = el('div', 'landing-entry', consoleBox);
  entry.setAttribute('aria-label', STRINGS.startTitle);

  const tabBar = el('div', 'landing-tabs', entry);
  const joinTab = el('span', 'landing-tab active', tabBar);
  joinTab.textContent = STRINGS.landingTabJoin;
  const createTab = document.createElement('a');
  createTab.className = 'landing-tab';
  createTab.setAttribute('href', '?create=1');
  createTab.textContent = STRINGS.landingTabCreate;
  tabBar.append(createTab);

  const entryBody = el('div', 'landing-entry-body', entry);
  const entryLabel = el('label', 'landing-entry-hint', entryBody) as HTMLLabelElement;
  entryLabel.htmlFor = 'landing-match';
  entryLabel.textContent = STRINGS.landingInputHint;

  const form = document.createElement('form');
  form.className = 'hud-form';
  // A plain GET form: the browser itself goes to the address, so this file calls no navigation function (the 161 scan).
  form.method = 'get';
  form.action = window.location.pathname;

  const input = document.createElement('input');
  input.id = 'landing-match';
  input.type = 'text';
  input.name = 'match';
  input.className = 'hud-input';
  input.autocomplete = 'off';
  input.placeholder = STRINGS.landingInputPlaceholder;

  const spectateInput = document.createElement('input');
  spectateInput.type = 'hidden';
  spectateInput.name = 'spectate';
  spectateInput.value = '1';
  spectateInput.disabled = true;

  const enter = document.createElement('button');
  enter.type = 'submit';
  enter.className = 'hud-btn primary';
  enter.textContent = STRINGS.startEnter;

  const problem = document.createElement('div');
  problem.className = 'hud-messages';
  problem.setAttribute('role', 'alert');

  form.append(input, spectateInput, enter);
  entryBody.append(form, problem);

  form.addEventListener('submit', (event) => {
    const address = matchAddress(input.value);
    if (!address.ok) {
      event.preventDefault();
      spectateInput.disabled = true;
      problem.textContent = STRINGS.startInvalid;
      return;
    }
    // The form sends the match code (and spectate=1 for spectator links): a pasted link is reduced to them first.
    input.value = address.id;
    spectateInput.disabled = address.spectate !== true;
  });

  // Divider + Create Match proposal inside the console card (FR-794).
  const divider = el('div', 'landing-divider', entryBody);
  el('span', '', divider).textContent = STRINGS.landingNoLink;

  const createBox = el('div', 'landing-create-box', entryBody);
  const createCopy = el('div', 'landing-create-copy', createBox);
  el('div', 'landing-create-title', createCopy).textContent = STRINGS.landingCreatePromptTitle;
  el('div', 'landing-create-sub', createCopy).textContent = STRINGS.landingCreatePromptSub;
  const createLink = document.createElement('a');
  createLink.className = 'landing-toggle';
  createLink.setAttribute('href', '?create=1');
  createLink.textContent = STRINGS.landingCreateToggle;
  createBox.append(createLink);

  // 3 concise rule columns below the console card.
  const rules = el('div', 'landing-rules', consoleBox);
  for (const [title, text] of [
    [STRINGS.landingRule1Title, STRINGS.landingRule1Text],
    [STRINGS.landingRule2Title, STRINGS.landingRule2Text],
    [STRINGS.landingRule3Title, STRINGS.landingRule3Text],
  ] as const) {
    const col = el('div', 'landing-rule', rules);
    el('div', 'landing-rule-title', col).textContent = title;
    el('div', 'landing-rule-text', col).textContent = text;
  }

  // Footer: development tools (dev builds only) and the static atlas caption badge.
  const footer = el('footer', 'landing-footer', shell);
  if (import.meta.env.DEV) {
    const tools = el('div', 'hud-tools', footer);
    for (const [href, label] of [
      ['?seed=1', STRINGS.debugTitle],
      ['/client.html', STRINGS.clientTitle],
    ] as const) {
      const link = document.createElement('a');
      link.setAttribute('href', href);
      link.textContent = label;
      tools.append(link);
    }
  }

  const badge = el('div', 'landing-badge', footer);
  el('span', 'landing-badge-caption', badge).textContent = atlasCaption(plate);
}

/** Dedicated Create Match screen (`/?create=1`, spec 046 FR-795..FR-798). */
export function showCreate(): void {
  const canvas = document.getElementById('map');
  const labels = document.getElementById('labels');
  if (canvas !== null) canvas.style.display = 'none';
  if (labels !== null) labels.style.display = 'none';
  const panel = document.getElementById('panel');
  if (panel === null) return;

  installLandingStyles();
  document.title = `${STRINGS.createTitle} - ${STRINGS.landingBrand}`;

  panel.replaceChildren();
  const root = el('div', 'hud', panel);
  root.dataset.state = 'start';
  root.dataset.layout = layoutFor(window.innerWidth);
  window.addEventListener('resize', () => {
    root.dataset.layout = layoutFor(window.innerWidth);
  });

  const stage = el('main', 'landing', root);
  // Two stacked backdrop layers allow a short, subtle crossfade whenever the selected map changes.
  const bgLayers = [
    el('div', 'landing-atlas create-bg-layer is-active', stage),
    el('div', 'landing-atlas create-bg-layer', stage),
  ] as const;
  for (const layer of bgLayers) layer.setAttribute('aria-hidden', 'true');
  let activeLayer: 0 | 1 = 0;
  let currentBgUrl: string | undefined;
  let currentMapId: string | undefined;

  const updateBackground = (mapId: string, url: string | undefined): void => {
    if (mapId === currentMapId && url === currentBgUrl) return;
    currentMapId = mapId;
    if (url === currentBgUrl) {
      bgLayers[activeLayer].dataset.plate = mapId;
      return;
    }
    currentBgUrl = url;
    const nextLayer: 0 | 1 = activeLayer === 0 ? 1 : 0;
    const incoming = bgLayers[nextLayer];
    const outgoing = bgLayers[activeLayer];
    incoming.dataset.plate = mapId;
    incoming.style.backgroundImage = url !== undefined ? `url("${url}")` : 'none';
    incoming.classList.add('is-active');
    outgoing.classList.remove('is-active');
    activeLayer = nextLayer;
  };

  el('div', 'landing-veil create-veil', stage).setAttribute('aria-hidden', 'true');

  const page = el('div', 'create-page', stage);
  const topbar = el('header', 'create-topbar', page);
  const topLeft = el('div', 'create-topbar-left', topbar);
  const back = document.createElement('a');
  back.className = 'create-back';
  back.setAttribute('href', '?start=1');
  back.textContent = STRINGS.createBack;
  wireBackLink(back);
  topLeft.append(back);
  el('h1', 'create-heading', topLeft).textContent = STRINGS.createTitle;

  const topRight = el('div', 'create-topbar-right', topbar);
  mountLanguageSelector(topRight, { mobileShort: true, dialogHost: root });
  mountAccount(topRight, { net: playNets().net, base: pageServerOrigin(), placement: 'inline' });

  mountCreate(page, {
    net: playNets().net,
    storage: safeLocalStorage() ?? NOOP_STORAGE,
    makeId: requestId,
    onCreated: enterCreated,
    onSelectMap: updateBackground,
  });
}
