// Profile Variant A dialog (spec 049 FR-859..FR-863, NFR-244): centred modal on desktop, bottom sheet on phone.
// Fetches GET /account/profile via PlayNet, renders 4 metric cards and up to 5 recent matches with cached map thumbnails,
// and closes via Escape, backdrop click or close button while restoring focus to its trigger without interrupting any stream.
import { mapSourceOf, type MapSource } from '../core/map-source';
import { profileErrorState, profileLoadingState, profileReadyState, type ProfileView } from '../core/profile-view';
import { STRINGS } from '../core/strings';
import { ACCOUNT_CSS } from './account-style';
import { createAvatarNode } from './avatar';
import { mountLanguageSelector } from './language-selector';
import type { PlayNet } from './live-net';
import { loadMapPreview, type MapPreviewResult } from './map-thumbnails';

const STYLE_ID = 'account-style';
const TITLE_ID = 'profile-dialog-title';
const AVATAR_PX = 56;
const AVATAR_LOOK = 'profile-avatar';
const THUMB_W = 48;
const THUMB_H = 36;

export interface ProfileModalDeps {
  readonly net: PlayNet;
  /** Host element where the modal scrim mounts (typically the `.hud` root carrying `data-layout`). */
  readonly host: HTMLElement;
  /** Control that opened the modal; receives focus again on close (FR-860). */
  readonly trigger?: HTMLElement;
  /** Optional map preview loader override for unit tests; defaults to `loadMapPreview`. */
  readonly loadPreview?: (source: MapSource, net: PlayNet) => Promise<MapPreviewResult>;
  /** Optional document override for unit tests; defaults to global `document`. */
  readonly doc?: Document;
}

export interface ProfileModalHandle {
  readonly scrim: HTMLElement;
  readonly close: () => void;
}

function make(doc: Document, tag: string, className: string, parent?: HTMLElement): HTMLElement {
  const node = doc.createElement(tag);
  if (className !== '') node.className = className;
  parent?.append(node);
  return node;
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID) !== null) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = ACCOUNT_CSS;
  doc.head.append(style);
}

const FOCUSABLE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA']);

/** Collects visible, enabled focusable elements inside `root` in DOM order for modal Tab trapping. */
function focusablesOf(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walk = (node: HTMLElement): void => {
    if (node.hidden) return;
    if (FOCUSABLE_TAGS.has(node.tagName) && (node as HTMLButtonElement).disabled !== true) out.push(node);
    for (const child of Array.from(node.children)) walk(child as HTMLElement);
  };
  walk(root);
  return out;
}

/** Opens the personal profile modal over `deps.host` and loads `GET /account/profile`. */
export function openProfileModal(deps: ProfileModalDeps): ProfileModalHandle {
  const doc = deps.doc ?? document;
  const loadPreview = deps.loadPreview ?? ((source: MapSource, net: PlayNet) => loadMapPreview(source, net));
  ensureStyle(doc);

  const scrim = make(doc, 'div', 'profile-scrim', deps.host);
  const dialog = make(doc, 'div', 'profile-dialog', scrim);
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', TITLE_ID);

  const handle = make(doc, 'div', 'profile-sheet-handle', dialog);
  handle.setAttribute('aria-hidden', 'true');

  const bar = make(doc, 'div', 'profile-bar', dialog);
  const heading = make(doc, 'h2', 'profile-dialog-title', bar);
  heading.id = TITLE_ID;
  heading.textContent = STRINGS.profileTitle;

  const barActions = make(doc, 'div', 'profile-bar-actions', bar);
  mountLanguageSelector(barActions, { compact: true, mobileShort: true, dialogHost: deps.host, doc });

  const closeBtn = make(doc, 'button', 'profile-close', barActions) as HTMLButtonElement;
  closeBtn.type = 'button';
  closeBtn.textContent = STRINGS.profileCloseIcon;
  closeBtn.setAttribute('aria-label', STRINGS.profileClose);

  const body = make(doc, 'div', 'profile-body', dialog);

  let closed = false;
  let seq = 0;

  const close = (): void => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKey);
    scrim.remove();
    if (deps.trigger && deps.trigger.isConnected !== false) deps.trigger.focus();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (scrim.isConnected === false || scrim.parentElement == null) {
      close();
      return;
    }
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const list = focusablesOf(dialog);
    if (list.length === 0) return;
    const first = list[0]!;
    const last = list[list.length - 1]!;
    const active = doc.activeElement;
    if (event.shiftKey) {
      if (active === first || active === null || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || active === null || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  scrim.addEventListener('click', (event: Event) => {
    if (event.target === scrim) close();
  });
  closeBtn.addEventListener('click', close);
  doc.addEventListener('keydown', onKey);

  const renderLoading = (): void => {
    const state = profileLoadingState();
    body.replaceChildren();
    const note = make(doc, 'p', 'profile-status', body);
    note.setAttribute('role', 'status');
    note.textContent = state.message;
  };

  const renderError = (outcome: string): void => {
    const state = profileErrorState(outcome);
    body.replaceChildren();
    const box = make(doc, 'div', 'profile-error-box', body);
    const err = make(doc, 'p', 'profile-error', box);
    err.setAttribute('role', 'alert');
    err.textContent = state.message;
    const retry = make(doc, 'button', 'hud-btn primary profile-retry', box) as HTMLButtonElement;
    retry.type = 'button';
    retry.textContent = state.retryLabel;
    retry.addEventListener('click', () => void load());
  };

  const renderReady = (view: ProfileView, run: number): void => {
    body.replaceChildren();

    const head = make(doc, 'div', 'profile-head', body);
    head.append(createAvatarNode(doc, view.avatar, { px: AVATAR_PX, className: AVATAR_LOOK }));
    const info = make(doc, 'div', 'profile-head-info', head);
    make(doc, 'div', 'profile-name', info).textContent = view.name;
    make(doc, 'div', 'profile-since', info).textContent = view.memberSince;

    const grid = make(doc, 'div', 'profile-grid', body);
    for (const card of view.cards) {
      const box = make(doc, 'div', 'profile-card', grid);
      make(doc, 'span', 'profile-card-label', box).textContent = card.label;
      make(doc, 'span', 'profile-card-value hud-num', box).textContent = card.value;
      make(doc, 'span', 'profile-card-sub', box).textContent = card.sub;
    }

    const recent = make(doc, 'section', 'profile-recent', body);
    make(doc, 'h3', 'profile-recent-title', recent).textContent = view.recentHeading;

    if (view.emptyMessage !== undefined) {
      make(doc, 'p', 'profile-empty', recent).textContent = view.emptyMessage;
      return;
    }

    const list = make(doc, 'ul', 'profile-list', recent);
    for (const row of view.recent) {
      const item = make(doc, 'li', 'profile-row', list);
      const thumb = make(doc, 'div', 'profile-thumb', item);
      thumb.setAttribute('aria-hidden', 'true');
      void loadPreview(mapSourceOf(row), deps.net).then((result) => {
        if (closed || run !== seq || result.url === undefined) return;
        const img = make(doc, 'img', 'profile-thumb-img', thumb);
        img.setAttribute('src', result.url);
        img.setAttribute('alt', '');
        img.setAttribute('loading', 'lazy');
        img.setAttribute('decoding', 'async');
        img.setAttribute('width', String(THUMB_W));
        img.setAttribute('height', String(THUMB_H));
      });

      const rowInfo = make(doc, 'div', 'profile-row-info', item);
      make(doc, 'span', 'profile-row-map', rowInfo).textContent = row.mapName;
      make(doc, 'span', 'profile-row-meta', rowInfo).textContent = row.meta;

      const stats = make(doc, 'div', 'profile-row-stats', item);
      make(doc, 'span', row.isTop ? 'profile-rank top hud-num' : 'profile-rank hud-num', stats).textContent = row.rankBadge;
      const nums = make(doc, 'div', 'profile-row-nums', stats);
      make(doc, 'span', 'profile-row-pts hud-num', nums).textContent = row.points;
      make(doc, 'span', 'profile-row-hits hud-num', nums).textContent = row.hits;
    }
  };

  const load = async (): Promise<void> => {
    const run = ++seq;
    renderLoading();
    const read = await deps.net.profile();
    if (closed || run !== seq) return;
    if (!read.ok) {
      renderError(read.outcome);
      return;
    }
    renderReady(profileReadyState(read.value).data, run);
  };

  closeBtn.focus();
  void load();
  return { scrim, close };
}
