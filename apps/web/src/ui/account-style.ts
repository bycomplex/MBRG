// Stylesheet of the account control (spec 048 FR-835, FR-836, FR-838): the sign-in link or the avatar chip with its menu, the
// delete confirmation and the failed sign-in message. Uses only --hud-* tokens and black rgba shadows; layout follows data-layout.
export const ACCOUNT_CSS = `
.account { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; min-width: 0; }
.account-floating { position: absolute; top: 20px; right: 48px; z-index: 3; }
.account-slot { display: flex; justify-content: flex-end; }
.account-slot:empty { display: none; }
.account-signin { min-height: 40px; padding: 0 18px; white-space: nowrap; font: 600 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.12em; }
.account-chip { display: inline-flex; align-items: center; gap: 10px; max-width: 260px; min-height: 40px; padding: 0 12px 0 4px; border: 0; border-radius: 0; cursor: pointer; background: var(--hud-wood); color: var(--hud-text); font: 500 14px var(--hud-body, Spectral, Georgia, serif); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); }
.account-chip:hover, .account-chip[aria-expanded="true"] { box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.account-avatar { flex: none; width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; background: var(--hud-wood2); color: var(--hud-gilt); font: 700 15px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); object-fit: cover; }
.account-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.account-menu { position: absolute; z-index: 2; top: 100%; right: 0; margin-top: 4px; min-width: 190px; display: flex; flex-direction: column; background: var(--hud-dock); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 8px 24px rgba(0, 0, 0, 0.5); }
.account-menu[hidden] { display: none; }
.account-item { min-height: 40px; padding: 0 14px; border: 0; border-radius: 0; text-align: left; cursor: pointer; background: transparent; color: var(--hud-text); font: 600 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; }
.account-item:hover { background: var(--hud-wood); }
.account-item-danger { color: var(--hud-ember); }
.account-notice { position: absolute; top: 100%; right: 0; z-index: 1; margin: 6px 0 0; width: max-content; max-width: min(340px, calc(100vw - 32px)); padding: 8px 12px; background: var(--hud-panel); color: var(--hud-ember); font-size: 13px; box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); }
.account-notice[hidden] { display: none; }
.account-notice-done { color: var(--hud-text); }
.account-scrim { position: fixed; inset: 0; z-index: 10; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0, 0, 0, 0.66); }
.account-dialog { width: 100%; max-width: 420px; padding: 20px; display: flex; flex-direction: column; gap: 12px; background: var(--hud-panel); color: var(--hud-text); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 12px 40px rgba(0, 0, 0, 0.6); text-align: left; }
.account-dialog-title { margin: 0; color: var(--hud-gilt); font: 700 20px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.08em; }
.account-dialog-text { margin: 0; font-size: 14px; line-height: 1.5; }
.account-dialog-error { margin: 0; color: var(--hud-ember); font-size: 13px; }
.account-dialog-error:empty { display: none; }
.account-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.account-danger { background: var(--hud-ember); color: var(--hud-on-gilt); box-shadow: none; font-weight: 600; }
.account-inline { flex-direction: row; align-items: center; gap: 12px; }
.account-inline .account-notice { position: static; margin: 0; }
.create-topbar .account { flex: 0 1 auto; }
.hud[data-layout="phone"] .account-inline { flex-wrap: wrap; justify-content: flex-end; }
.hud[data-layout="phone"] .account-floating { top: 16px; right: 16px; }
.hud[data-layout="phone"] .account-signin, .hud[data-layout="phone"] .account-chip, .hud[data-layout="phone"] .account-item { min-height: 44px; }
.hud[data-layout="phone"] .account-chip { max-width: 180px; }
.hud[data-layout="phone"] .account-dialog-actions .hud-btn { flex: 1 1 100%; min-height: 44px; }
`;
