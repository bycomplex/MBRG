// "Mis mapas" screen (`?maps=1`, spec 052 M3, FR-954, FR-973, FR-975):
// lists the signed-in owner's private maps with thumbnails, quota summary, pending-edit notices with discard,
// delete confirmation explaining what happens to running and finished matches, and empty state.
import type { OwnMap } from '@mbrg/protocol';
import { signInHref } from '../core/account';
import { layoutFor } from '../core/hud-layout';
import { cssVariables } from '../core/hud-tokens';
import { formatBytes } from '../core/import-form-model';
import { STRINGS, fillTemplate } from '../core/strings';
import { mountAccount } from './account-control';
import { wireBackLink } from './back-nav';
import { ACCOUNT_CSS } from './account-style';
import { LANDING_CSS } from './landing-style';
import { mountLanguageSelector } from './language-selector';
import { pageServerOrigin } from './live-config';
import { PANEL_CSS } from './live-panel-style';
import { loadOwnMapPreview } from './map-thumbnails';
import { MY_MAPS_CSS } from './my-maps-style';
import { button, h } from './play-dom';
import { playNets } from './play-main';

const DEL_TITLE_ID = 'mymaps-del-title';
const DEL_TEXT_ID = 'mymaps-del-text';

function installMyMapsStyles(): void {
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
  if (document.getElementById('mymaps-style') === null) {
    const style = document.createElement('style');
    style.id = 'mymaps-style';
    style.textContent = MY_MAPS_CSS;
    document.head.append(style);
  }
}

export function showMyMaps(): void {
  const canvas = document.getElementById('map');
  const labels = document.getElementById('labels');
  if (canvas !== null) canvas.style.display = 'none';
  if (labels !== null) labels.style.display = 'none';
  const panel = document.getElementById('panel');
  if (panel === null) return;

  installMyMapsStyles();
  document.title = `${STRINGS.myMapsTitle} - ${STRINGS.landingBrand}`;

  panel.replaceChildren();
  const root = h('div', 'hud', panel);
  root.dataset.state = 'start';
  root.dataset.layout = layoutFor(window.innerWidth);
  window.addEventListener('resize', () => {
    root.dataset.layout = layoutFor(window.innerWidth);
  });

  const stage = h('main', 'landing', root);
  h('div', 'landing-veil', stage).setAttribute('aria-hidden', 'true');

  const page = h('div', 'mymaps-page', stage);
  const topbar = h('header', 'create-topbar', page);
  const topLeft = h('div', 'create-topbar-left', topbar);
  const backLink = h('a', 'create-back', topLeft) as HTMLAnchorElement;
  backLink.textContent = STRINGS.createBack;
  wireBackLink(backLink);
  h('h1', 'create-heading', topLeft).textContent = STRINGS.myMapsTitle;

  const topRight = h('div', 'mymaps-topbar-right', topbar);
  const importLink = h('a', 'hud-btn primary', topRight) as HTMLAnchorElement;
  importLink.setAttribute('href', '?import=1');
  importLink.textContent = STRINGS.myMapsImportBtn;
  importLink.hidden = true;

  const { net } = playNets();
  const base = pageServerOrigin();
  mountLanguageSelector(topRight, { mobileShort: true, dialogHost: root });
  mountAccount(topRight, { net, base, placement: 'inline' });

  const problem = h('div', 'hud-messages', page);
  problem.setAttribute('role', 'alert');
  const body = h('div', 'mymaps-body', page);

  let maps: OwnMap[] = [];

  const renderGate = (message: string, action?: { label: string; href?: string; onClick?: () => void }): void => {
    importLink.hidden = true;
    body.replaceChildren();
    const card = h('section', 'mymaps-empty', body);
    h('p', 'mymaps-empty-text', card).textContent = message;
    if (action !== undefined) {
      if (action.href !== undefined) {
        const a = h('a', 'hud-btn primary', card) as HTMLAnchorElement;
        a.setAttribute('href', action.href);
        a.textContent = action.label;
      } else if (action.onClick !== undefined) {
        button(card, action.label, action.onClick, 'hud-btn primary');
      }
    }
  };

  const confirmDelete = (item: OwnMap): void => {
    const scrim = h('div', 'account-scrim', root);
    const dialog = h('div', 'account-dialog', scrim);
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', DEL_TITLE_ID);
    dialog.setAttribute('aria-describedby', DEL_TEXT_ID);

    const heading = h('h2', 'account-dialog-title', dialog);
    heading.id = DEL_TITLE_ID;
    heading.textContent = fillTemplate(STRINGS.myMapsDeleteTitle, { name: item.name });

    const text = h('p', 'account-dialog-text', dialog);
    text.id = DEL_TEXT_ID;
    text.textContent = STRINGS.myMapsDeleteText;

    const dialogErr = h('p', 'account-dialog-error', dialog);
    dialogErr.setAttribute('role', 'alert');

    const actions = h('div', 'account-dialog-actions', dialog);
    const close = (): void => {
      document.removeEventListener('keydown', onKey);
      scrim.remove();
    };
    const cancel = button(actions, STRINGS.accountDeleteCancel, close);
    const confirm = button(
      actions,
      STRINGS.myMapsDeleteConfirm,
      () => {
        dialogErr.textContent = '';
        cancel.disabled = true;
        confirm.disabled = true;
        confirm.textContent = STRINGS.myMapsDeleteWorking;
        void net.deleteOwnMap(item.id).then((res) => {
          if (!res.ok) {
            cancel.disabled = false;
            confirm.disabled = false;
            confirm.textContent = STRINGS.myMapsDeleteConfirm;
            dialogErr.textContent = STRINGS.myMapsActionFailed;
            return;
          }
          close();
          maps = maps.filter((m) => m.id !== item.id);
          renderList();
        });
      },
      'hud-btn account-danger',
    );
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !cancel.disabled) close();
    };
    document.addEventListener('keydown', onKey);
    cancel.focus();
  };

  const renderList = (): void => {
    importLink.hidden = false;
    body.replaceChildren();
    if (maps.length === 0) {
      const empty = h('section', 'mymaps-empty', body);
      h('h2', 'mymaps-empty-title', empty).textContent = STRINGS.myMapsEmptyTitle;
      h('p', 'mymaps-empty-text', empty).textContent = STRINGS.myMapsEmptyText;
      const cta = h('a', 'hud-btn primary', empty) as HTMLAnchorElement;
      cta.setAttribute('href', '?import=1');
      cta.textContent = STRINGS.myMapsEmptyBtn;
      return;
    }

    const totalBytes = maps.reduce((acc, m) => acc + m.bytes, 0);
    const quota = h('div', 'mymaps-quota hud-num', body);
    h('span', '', quota).textContent = fillTemplate(STRINGS.myMapsQuota, {
      count: maps.length,
      size: formatBytes(totalBytes),
    });

    const list = h('div', 'mymaps-list', body);
    for (const item of maps) {
      const row = h('article', 'mymaps-row', list);
      const thumb = h('div', 'mymaps-thumb', row);
      thumb.setAttribute('aria-hidden', 'true');
      void loadOwnMapPreview(item.id, item.version, net).then((preview) => {
        if (preview.url !== undefined) thumb.style.backgroundImage = `url("${preview.url}")`;
      });

      const info = h('div', 'mymaps-info', row);
      const head = h('div', 'mymaps-head', info);
      h('h2', 'mymaps-name', head).textContent = item.name;
      if (item.pending !== undefined) {
        h('span', 'mymaps-tag is-pending', head).textContent = STRINGS.myMapsPendingTag;
      } else {
        h('span', 'mymaps-tag hud-num', head).textContent = fillTemplate(STRINGS.myMapsVersionTag, { value: item.version });
      }
      h('div', 'mymaps-meta hud-num', info).textContent = fillTemplate(STRINGS.myMapsCardMeta, {
        count: item.territories,
        total: item.factions,
        size: formatBytes(item.bytes),
      });

      if (item.pending !== undefined) {
        const pendingBox = h('div', 'mymaps-pending-box', info);
        pendingBox.setAttribute('role', 'status');
        const n = item.pending.runningMatches;
        h('span', 'mymaps-pending-text', pendingBox).textContent =
          n === 1 ? STRINGS.myMapsPendingOne : fillTemplate(STRINGS.myMapsPendingMany, { count: n });
        const discardBtn = button(
          pendingBox,
          STRINGS.myMapsDiscardBtn,
          () => {
            problem.textContent = '';
            discardBtn.disabled = true;
            void net.discardOwnMapEdit(item.id).then((res) => {
              discardBtn.disabled = false;
              if (!res.ok) {
                problem.textContent = STRINGS.myMapsActionFailed;
                return;
              }
              maps = maps.map((m) => (m.id === item.id ? res.value : m));
              renderList();
            });
          },
          'hud-btn account-danger',
        );
      }

      const actions = h('div', 'mymaps-actions', row);
      if (item.pending !== undefined) {
        const disabledCreate = button(actions, STRINGS.myMapsCreateBtn, () => undefined, 'hud-btn primary');
        disabledCreate.disabled = true;
      } else {
        const createLink = h('a', 'hud-btn primary', actions) as HTMLAnchorElement;
        createLink.setAttribute('href', `?create=1&map=${item.id}`);
        createLink.textContent = STRINGS.myMapsCreateBtn;
      }

      const reimportLink = h('a', 'hud-btn', actions) as HTMLAnchorElement;
      reimportLink.setAttribute('href', `?import=${item.id}`);
      reimportLink.textContent = STRINGS.myMapsReimportBtn;

      button(actions, STRINGS.myMapsDeleteBtn, () => confirmDelete(item), 'hud-btn account-danger');
    }
  };

  const load = (): void => {
    problem.textContent = '';
    body.replaceChildren();
    h('p', 'hud-note', body).textContent = STRINGS.createLoading;
    void net.config().then(async (cfg) => {
      if (!cfg.ok) {
        renderGate(STRINGS.createConfigFailed, { label: STRINGS.createRetry, onClick: load });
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
      const list = await net.ownMaps();
      if (!list.ok) {
        renderGate(STRINGS.myMapsLoadFailed, { label: STRINGS.createRetry, onClick: load });
        return;
      }
      maps = [...list.value];
      renderList();
    });
  };

  load();
}
