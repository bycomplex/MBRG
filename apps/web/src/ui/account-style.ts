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
.account-item { display: flex; align-items: center; box-sizing: border-box; text-decoration: none; min-height: 40px; padding: 0 14px; border: 0; border-radius: 0; text-align: left; cursor: pointer; background: transparent; color: var(--hud-text); font: 600 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; }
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

/* Profile Variant A (spec 049 FR-859..FR-862): centred modal on desktop, bottom sheet on phone. */
.profile-scrim { position: fixed; inset: 0; z-index: 20; box-sizing: border-box; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(0, 0, 0, 0.72); }
.profile-dialog { position: relative; box-sizing: border-box; width: 100%; min-width: 0; max-width: 540px; max-height: min(86vh, 720px); display: flex; flex-direction: column; overflow: hidden; background: var(--hud-panel); color: var(--hud-text); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 18px 48px rgba(0, 0, 0, 0.7); text-align: left; }
.profile-sheet-handle { display: none; }
.profile-bar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--hud-wood2); background: var(--hud-dock); }
.profile-dialog-title { margin: 0; color: var(--hud-gilt); font: 700 18px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; }
.profile-close { flex: none; min-width: 36px; min-height: 36px; padding: 0; border: 0; cursor: pointer; background: var(--hud-wood2); color: var(--hud-text); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); font: 600 20px/1 var(--hud-body, Spectral, Georgia, serif); }
.profile-close:hover { color: var(--hud-gilt); box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.profile-body { flex: 1 1 auto; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; gap: 16px; }
.profile-status { margin: 24px 0; text-align: center; color: var(--hud-muted); font-size: 14px; }
.profile-error-box { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 20px 8px; text-align: center; }
.profile-error { margin: 0; color: var(--hud-ember); font-size: 14px; }
.profile-head { display: flex; align-items: center; gap: 14px; min-width: 0; }
.profile-avatar { font-size: 24px; }
.profile-head-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.profile-name { font: 700 20px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); color: var(--hud-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-since { font-size: 13px; color: var(--hud-muted); }
.profile-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.profile-card { padding: 10px 12px; background: var(--hud-umber); border: 1px solid var(--hud-wood2); display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.profile-card-label { font: 600 10.5px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; color: var(--hud-muted); text-transform: uppercase; }
.profile-card-value { font: 700 20px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif); color: var(--hud-gilt); }
.profile-card-sub { font-size: 11.5px; color: var(--hud-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-recent { display: flex; flex-direction: column; gap: 8px; }
.profile-recent-title { margin: 0; font: 600 12px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.12em; color: var(--hud-gilt); text-transform: uppercase; }
.profile-empty { margin: 4px 0 0; padding: 14px 12px; background: var(--hud-umber); border: 1px solid var(--hud-wood2); color: var(--hud-muted); font-size: 13.5px; text-align: center; }
.profile-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.profile-row { display: flex; align-items: center; gap: 10px; padding: 8px 10px; background: var(--hud-umber); border: 1px solid var(--hud-wood2); min-width: 0; }
.profile-thumb { position: relative; flex: none; width: 48px; height: 36px; overflow: hidden; background: var(--hud-wood); border: 1px solid var(--hud-gilt-dim); }
.profile-thumb-img { display: block; width: 100%; height: 100%; object-fit: cover; }
.profile-row-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.profile-row-map { font-size: 13.5px; font-weight: 600; color: var(--hud-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-row-meta { font-size: 11.5px; color: var(--hud-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-row-stats { flex: none; display: flex; align-items: center; gap: 8px; }
.profile-rank { min-width: 30px; padding: 2px 6px; text-align: center; background: var(--hud-wood); border: 1px solid var(--hud-wood2); color: var(--hud-text); font: 700 12px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); }
.profile-rank.top { border-color: var(--hud-gilt); color: var(--hud-gilt); }
.profile-row-nums { min-width: 52px; display: flex; flex-direction: column; align-items: flex-end; gap: 1px; }
.profile-row-pts { font-size: 13px; font-weight: 600; color: var(--hud-text); }
.profile-row-hits { font-size: 11px; color: var(--hud-muted); }

.hud[data-layout="phone"] .profile-scrim { align-items: flex-end; padding: 0; }
.hud[data-layout="phone"] .profile-dialog { max-width: 100%; max-height: 88vh; box-shadow: inset 0 1px 0 0 var(--hud-gilt-dim), 0 -10px 32px rgba(0, 0, 0, 0.72); }
.hud[data-layout="phone"] .profile-sheet-handle { display: block; width: 44px; height: 4px; margin: 8px auto 0; background: var(--hud-gilt-dim); border-radius: 2px; }
.hud[data-layout="phone"] .profile-close { min-width: 44px; min-height: 44px; }
.hud[data-layout="phone"] .profile-body { padding: 14px; }
.hud[data-layout="phone"] .profile-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.hud[data-layout="phone"] .profile-retry { min-height: 44px; }
`;
