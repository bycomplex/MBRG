// The account control of Landing and Create Match (spec 048 FR-835, FR-836, FR-838): the sign-in link while sign-in is on and
// the visitor is signed out; the avatar chip with the sign-out and delete-account menu items while signed in; the confirmation of the
// deletion; the one message of a failed sign-in. Nothing is drawn while sign-in is off. The calls are the account calls of
// `PlayNet`; the decisions (what to show, the link, the message) are the pure ones of `core/account.ts`.
import { accountStateOf, signInFailure, signInHref, withoutSignInParam } from '../core/account';
import type { AccountState } from '../core/account';
import type { Me } from '@mbrg/protocol';
import { STRINGS, fillTemplate } from '../core/strings';
import type { PlayNet } from './live-net';
import { button, h } from './play-dom';
import { openProfileModal } from './profile-modal';

const TITLE_ID = 'account-dialog-title';
const TEXT_ID = 'account-dialog-text';

export interface AccountDeps {
  readonly net: PlayNet;
  /** The server origin, for the sign-in link. */
  readonly base: string;
  /** `floating`: placed at the top right of the page; `inline`: a child of a header that places it. */
  readonly placement: 'floating' | 'inline';
}

/** Who the visitor is, for the screens that need it (the join): the account when sign-in is on and the cookie holds one, otherwise none. */
export async function readAccount(net: PlayNet): Promise<Me | undefined> {
  const config = await net.config();
  if (!config.ok || !config.value.signIn) return undefined;
  const me = await net.me();
  return me.ok ? me.value : undefined;
}

/** Mounts the control in `parent`; it fills itself once the config and `/me` answer. */
export function mountAccount(parent: HTMLElement, deps: AccountDeps): void {
  const root = h('div', `account account-${deps.placement}`, parent);
  const notice = h('p', 'account-notice', root);
  notice.setAttribute('role', 'alert');
  notice.hidden = true;
  const slot = h('div', 'account-slot', root);

  const say = (text: string | undefined, done = false): void => {
    notice.textContent = text ?? '';
    notice.hidden = text === undefined;
    notice.classList.toggle('account-notice-done', done);
  };

  // FR-838: the message of a failed sign-in is shown once, then the parameter leaves the address (a reload does not show it again).
  const failure = signInFailure(window.location.search);
  if (failure !== undefined) {
    say(failure);
    window.history.replaceState(null, '', `${window.location.pathname}${withoutSignInParam(window.location.search)}${window.location.hash}`);
  }

  let closeMenu: () => void = () => undefined;
  const render = (state: AccountState, userMaps = false): void => {
    closeMenu();
    slot.replaceChildren();
    if (state.state === 'off') return;
    if (state.state === 'out') {
      const link = h('a', 'hud-btn primary account-signin', slot) as HTMLAnchorElement;
      const back = `${window.location.pathname}${withoutSignInParam(window.location.search)}`;
      link.setAttribute('href', signInHref(deps.base, back));
      link.textContent = STRINGS.accountSignIn;
      return;
    }
    const chip = h('button', 'account-chip', slot) as HTMLButtonElement;
    chip.type = 'button';
    chip.setAttribute('aria-haspopup', 'menu');
    chip.setAttribute('aria-expanded', 'false');
    chip.setAttribute('aria-label', fillTemplate(STRINGS.accountMenuLabel, { name: state.name }));
    if (state.avatar === undefined) {
      h('span', 'account-avatar', chip).textContent = state.initial;
    } else {
      const image = h('img', 'account-avatar', chip) as HTMLImageElement;
      image.alt = '';
      image.width = 32;
      image.height = 32;
      image.referrerPolicy = 'no-referrer';
      image.setAttribute('referrerpolicy', 'no-referrer');
      image.setAttribute('src', state.avatar);
      // A CDN that does not answer leaves the initial, not a broken image.
      image.addEventListener('error', () => image.replaceWith(Object.assign(h('span', 'account-avatar'), { textContent: state.initial })));
    }
    h('span', 'account-name', chip).textContent = state.name;
    const menu = h('div', 'account-menu', slot);
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const item = (label: string, onClick: () => void, danger = false): void => {
      const node = button(menu, label, onClick, danger ? 'account-item account-item-danger' : 'account-item');
      node.setAttribute('role', 'menuitem');
    };
    const setOpen = (open: boolean): void => {
      menu.hidden = !open;
      chip.setAttribute('aria-expanded', String(open));
    };
    closeMenu = () => {
      setOpen(false);
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', escape);
    };
    const outside = (event: Event): void => {
      if (!slot.contains(event.target as Node)) closeMenu();
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      closeMenu();
      chip.focus();
    };
    chip.addEventListener('click', () => {
      if (menu.hidden !== true) return closeMenu();
      setOpen(true);
      document.addEventListener('click', outside);
      document.addEventListener('keydown', escape);
    });
    item(STRINGS.accountProfile, () => {
      closeMenu();
      say(undefined);
      openProfileModal({ net: deps.net, host: root, trigger: chip });
    });
    if (userMaps) {
      const link = h('a', 'account-item', menu) as HTMLAnchorElement;
      link.setAttribute('role', 'menuitem');
      link.setAttribute('href', '?maps=1');
      link.textContent = STRINGS.accountMyMaps;
      link.addEventListener('click', () => closeMenu());
    }
    item(STRINGS.accountSignOut, () => {
      closeMenu();
      say(undefined);
      void deps.net.signOut().then((read) => {
        if (read.ok) render({ state: 'out' });
        else say(STRINGS.accountActionFailed);
      });
    });
    item(STRINGS.accountDelete, () => {
      closeMenu();
      say(undefined);
      confirmDelete();
    }, true);
  };

  /** FR-836: the confirmation says what is deleted and what stays; only its confirm button reaches the server. */
  const confirmDelete = (): void => {
    const scrim = h('div', 'account-scrim', root);
    const dialog = h('div', 'account-dialog', scrim);
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', TITLE_ID);
    dialog.setAttribute('aria-describedby', TEXT_ID);
    const heading = h('h2', 'account-dialog-title', dialog);
    heading.id = TITLE_ID;
    heading.textContent = STRINGS.accountDeleteTitle;
    const text = h('p', 'account-dialog-text', dialog);
    text.id = TEXT_ID;
    text.textContent = STRINGS.accountDeleteText;
    const problem = h('p', 'account-dialog-error', dialog);
    problem.setAttribute('role', 'alert');
    const actions = h('div', 'account-dialog-actions', dialog);
    const close = (): void => {
      document.removeEventListener('keydown', onKey);
      scrim.remove();
    };
    const cancel = button(actions, STRINGS.accountDeleteCancel, close);
    const confirm = button(actions, STRINGS.accountDeleteConfirm, () => {
      problem.textContent = '';
      cancel.disabled = true;
      confirm.disabled = true;
      confirm.textContent = STRINGS.accountDeleteWorking;
      void deps.net.deleteAccount().then((read) => {
        if (read.ok) {
          close();
          render({ state: 'out' });
          say(STRINGS.accountDeleted, true);
          return;
        }
        cancel.disabled = false;
        confirm.disabled = false;
        confirm.textContent = STRINGS.accountDeleteConfirm;
        problem.textContent = STRINGS.accountActionFailed;
      });
    }, 'hud-btn account-danger');
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !cancel.disabled) close();
    };
    document.addEventListener('keydown', onKey);
    cancel.focus();
  };

  // The control exists only while the server says sign-in is on (FR-818); a visitor whose `/me` cannot be read is offered the sign-in.
  void deps.net.config().then((config) => {
    if (!config.ok || !config.value.signIn) return;
    const userMaps = config.value.userMaps === true;
    void deps.net.me().then((me) => render(accountStateOf(true, me.ok ? me.value : undefined), userMaps));
  });
}
