// Styles for "Mis mapas" and the own-maps section in Create Match (spec 052 M3, FR-973, FR-975).
// Uses --hud-* palette tokens and matches the approved M3 mockups on desktop and 390 px phone.

export const MY_MAPS_CSS = `
.mymaps-page {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 20px 32px 32px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  position: relative;
  z-index: 1;
}
.mymaps-topbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.mymaps-quota {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 16px;
  background: var(--hud-dock);
  border: 1px solid var(--hud-wood2);
  font-size: 13px;
  color: var(--hud-muted);
}
.mymaps-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mymaps-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mymaps-row {
  display: grid;
  grid-template-columns: 164px minmax(0, 1fr) auto;
  gap: 0;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
}
.mymaps-thumb {
  position: relative;
  background: var(--hud-umber);
  background-size: cover;
  background-position: center;
  border-right: 1px solid var(--hud-wood2);
  overflow: hidden;
  min-height: 118px;
}
.mymaps-info {
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  justify-content: center;
}
.mymaps-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.mymaps-name {
  margin: 0;
  font: 700 18px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  color: var(--hud-gilt);
}
.mymaps-tag {
  padding: 2px 7px;
  font: 600 10.5px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.1em;
  background: var(--hud-wood2);
  border: 1px solid var(--hud-gilt-dim);
  color: var(--hud-muted);
}
.mymaps-tag.is-pending {
  background: var(--hud-wood2);
  border-color: var(--hud-gilt);
  color: var(--hud-gilt);
}
.mymaps-meta { font-size: 13px; color: var(--hud-muted); }
.mymaps-pending-box {
  margin-top: 4px;
  padding: 10px 12px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-gilt);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.mymaps-pending-text { font-size: 13px; color: var(--hud-text); flex: 1 1 220px; }
.mymaps-actions {
  padding: 14px 16px;
  background: var(--hud-dock);
  border-left: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  min-width: 168px;
}
.mymaps-page a.hud-btn { justify-content: center; }
.mymaps-actions .hud-btn { width: 100%; text-decoration: none; box-sizing: border-box; }
.mymaps-empty {
  max-width: 520px;
  margin: 36px auto;
  padding: 32px 28px;
  text-align: center;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
  outline: 1px solid var(--hud-gilt-dim);
  outline-offset: -6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.mymaps-empty-title {
  margin: 0;
  font: 700 21px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  color: var(--hud-gilt);
}
.mymaps-empty-text {
  margin: 0;
  font-size: 14.5px;
  color: var(--hud-muted);
  max-width: 400px;
}

/* Own maps section inside Create Match (FR-975) */
.create-own-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 18px;
}
.create-catalog-link {
  font: 600 12px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.1em;
  color: var(--hud-gilt);
  text-decoration: none;
}
.create-catalog-link:hover { text-decoration: underline; }
.create-card.is-pending {
  opacity: 0.8;
  cursor: default;
  border-color: var(--hud-wood2);
}
.create-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.create-badge-priv {
  flex: none;
  padding: 1px 6px;
  font: 600 10px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  background: var(--hud-umber);
  border: 1px solid var(--hud-gilt-dim);
  color: var(--hud-gilt);
}
.create-pending-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
  padding: 5px 8px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-gilt);
  font-size: 11.5px;
  color: var(--hud-gilt);
}
.create-pending-discard {
  border: 0;
  background: none;
  padding: 0;
  color: var(--hud-ember);
  font: 500 11.5px var(--hud-body, Spectral, Georgia, serif);
  text-decoration: underline;
  cursor: pointer;
}
.create-priv-note {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--hud-wood2);
  font-size: 12px;
  color: var(--hud-text);
}

.hud[data-layout="phone"] .mymaps-page { padding: 10px 10px 24px; gap: 10px; }
.hud[data-layout="phone"] .mymaps-page .create-topbar { flex-wrap: wrap; gap: 10px; }
.hud[data-layout="phone"] .mymaps-page .create-topbar-left { flex: 1 1 100%; }
.hud[data-layout="phone"] .mymaps-topbar-right { width: 100%; justify-content: space-between; }
.hud[data-layout="phone"] .mymaps-topbar-right .hud-btn.primary { flex: 1; }
.hud[data-layout="phone"] .mymaps-row { grid-template-columns: 1fr; }
.hud[data-layout="phone"] .mymaps-thumb { height: 132px; border-right: 0; border-bottom: 1px solid var(--hud-wood2); }
.hud[data-layout="phone"] .mymaps-info { padding: 12px 14px; }
.hud[data-layout="phone"] .mymaps-actions { border-left: 0; border-top: 1px solid var(--hud-wood2); padding: 12px 14px; flex-direction: row; flex-wrap: wrap; }
.hud[data-layout="phone"] .mymaps-actions .hud-btn { flex: 1 1 110px; min-height: 44px; }
.hud[data-layout="phone"] .mymaps-pending-box { flex-direction: column; align-items: stretch; }
.hud[data-layout="phone"] .mymaps-pending-text { flex: none; }
.hud[data-layout="phone"] .mymaps-pending-box .hud-btn { width: 100%; min-height: 44px; }
`;
