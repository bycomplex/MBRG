// Styles for the map library screen (spec 052 delivery 1).
// Uses only HUD tokens from core/hud-tokens.ts and matches import-style.ts on desktop and 390 px phone.

export const IMPORT_LIBRARY_CSS = `
.lib-topbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.lib-topbar-actions > div:empty {
  display: none;
}
.lib-topbar-file-btn {
  min-height: 36px;
  padding: 0 14px;
  font-size: 13px;
}
.lib-topbar-file-btn[aria-pressed="true"] {
  border-color: var(--hud-gilt);
  color: var(--hud-gilt);
  background: var(--hud-wood2);
}
.lib-body {
  padding: 20px 22px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.lib-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-gilt-dim);
}
.lib-tab {
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-right: 1px solid var(--hud-wood2);
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--hud-muted);
  font: 600 13px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.lib-tab:last-child { border-right: 0; }
.lib-tab:hover { color: var(--hud-text); background: var(--hud-wood); }
.lib-tab[aria-selected="true"] {
  color: var(--hud-gilt);
  background: var(--hud-wood);
  border-bottom-color: var(--hud-gilt);
}
.lib-page :focus-visible,
.import-page :focus-visible {
  outline: 2px solid var(--hud-gilt);
  outline-offset: 2px;
}
.lib-loading-box {
  padding: 28px 20px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
  font-size: 14px;
  color: var(--hud-text);
}
.lib-bar {
  width: min(320px, 100%);
  height: 4px;
  background: var(--hud-wood2);
  overflow: hidden;
}
.lib-bar i {
  display: block;
  width: 40%;
  height: 100%;
  background: var(--hud-gilt);
  animation: lib-slide 1.3s ease-in-out infinite alternate;
}
@keyframes lib-slide {
  from { transform: translateX(0); }
  to { transform: translateX(150%); }
}
.lib-error-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.lib-card-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.lib-card {
  padding: 0;
  border: 1px solid var(--hud-gilt-dim);
  background: var(--hud-wood);
  color: var(--hud-text);
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  font: inherit;
  min-width: 0;
}
.lib-card:hover {
  background: var(--hud-wood2);
  border-color: var(--hud-gilt);
}
.lib-card[aria-pressed="true"] {
  background: var(--hud-wood2);
  border-color: var(--hud-gilt);
  box-shadow: inset 0 0 0 1px var(--hud-gilt);
}
.lib-card-thumb {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  aspect-ratio: 16 / 10;
  background: #24414d;
  border-bottom: 1px solid var(--hud-wood2);
  display: block;
  object-fit: contain;
}
.reg-continents {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.reg-cont-btn {
  min-height: 40px;
  padding: 6px 10px;
  border: 0;
  background: var(--hud-wood2);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 600 13px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.reg-cont-btn:hover { box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.reg-cont-btn[aria-pressed="true"] {
  background: var(--hud-gilt);
  color: var(--hud-on-gilt);
  box-shadow: none;
  font-weight: 700;
}
.reg-mode-panel {
  padding: 14px 16px;
  background: var(--hud-dock);
  border: 1px solid var(--hud-gilt-dim);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.reg-mode-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.reg-mode-title {
  margin: 0;
  font: 700 17px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  color: var(--hud-gilt);
}
.reg-mode-note {
  margin: 0;
  font-size: 13px;
  color: var(--hud-muted);
}
.reg-mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.reg-mode-grid.is-single {
  grid-template-columns: minmax(0, 1fr);
}
.reg-mode-foot {
  display: flex;
  justify-content: flex-end;
}
.reg-mode-foot .hud-btn {
  min-width: 170px;
  min-height: 42px;
  justify-content: center;
}
.lib-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.lib-prog-bar {
  width: min(320px, 100%);
  height: 4px;
  background: var(--hud-wood2);
  overflow: hidden;
}
.lib-prog-bar i {
  display: block;
  height: 100%;
  background: var(--hud-gilt);
  transition: width 0.2s ease;
}
.conv-prog-fill.is-moving {
  position: relative;
  overflow: hidden;
}
.conv-prog-fill.is-moving::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, rgba(255, 245, 210, 0.45), transparent);
  animation: lib-shimmer 1.4s ease-in-out infinite;
}
@keyframes lib-shimmer {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}
.lib-slow-note {
  margin: 0;
  font-size: 13px;
  color: var(--hud-muted);
  text-align: center;
}
@media (prefers-reduced-motion: reduce) {
  .lib-bar i,
  .conv-prog-fill.is-moving::after {
    animation: none;
  }
  .lib-prog-bar i,
  .conv-prog-fill {
    transition: none;
  }
}
.lib-card-body {
  padding: 10px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.lib-card-name {
  font: 700 16px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.05em;
  color: var(--hud-gilt);
}
.lib-card-meta {
  font-size: 13px;
  color: var(--hud-muted);
}
.lib-catalog {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--hud-wood2);
  background: var(--hud-umber);
  max-height: 290px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--hud-gilt-dim) var(--hud-umber);
}
.lib-catalog > li {
  border-bottom: 1px solid var(--hud-wood2);
}
.lib-catalog > li:last-child { border-bottom: 0; }
.lib-catalog-row {
  width: 100%;
  min-height: 44px;
  padding: 8px 14px;
  border: 0;
  background: transparent;
  color: var(--hud-text);
  font: 14px/1.3 var(--hud-body, Spectral, Georgia, serif);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  text-align: left;
  cursor: pointer;
}
.lib-catalog-row:hover { background: var(--hud-wood); }
.lib-catalog-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lib-catalog-meta {
  font-size: 13px;
  color: var(--hud-muted);
  white-space: nowrap;
  flex: none;
}
.lib-inv-bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}
.lib-inv-counts {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  min-width: min(360px, 100%);
}
.lib-inv-count-btn {
  min-height: 42px;
  padding: 6px 10px;
  border: 0;
  background: var(--hud-wood2);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 500 14px/1.2 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.lib-inv-count-btn:hover { box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.lib-inv-count-btn[aria-pressed="true"] {
  background: var(--hud-gilt);
  color: var(--hud-on-gilt);
  box-shadow: none;
  font-weight: 600;
}
.lib-inv-actions {
  display: flex;
  justify-content: center;
}
.lib-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 0;
  background: var(--hud-umber);
}
.lib-canvas-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--hud-umber);
}
.lib-canvas-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 800 / 520;
  background: #24414d;
  overflow: hidden;
}
.lib-canvas-stage.lib-inv-stage {
  aspect-ratio: auto;
  height: 400px;
}
.lib-canvas-stage canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
}
.lib-canvas-foot {
  padding: 8px 14px;
  background: var(--hud-dock);
  border-top: 1px solid var(--hud-wood2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: var(--hud-muted);
  min-height: 38px;
}
.lib-side {
  border-left: 1px solid var(--hud-gilt-dim);
  background: var(--hud-dock);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.lib-side-heading {
  margin: 0;
  font: 700 18px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  color: var(--hud-gilt);
}
.lib-group-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lib-flags-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lib-flags-check {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  background: var(--hud-wood);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  color: var(--hud-text);
  font: 14px/1.3 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
}
.lib-flags-check input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--hud-gilt);
  flex: none;
}
.lib-flags-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  background: var(--hud-pill-bg);
  border: 1px solid var(--hud-pill-edge);
  color: var(--hud-ember);
  font-size: 13px;
  line-height: 1.35;
}
.lib-radio-card {
  padding: 10px 14px;
  border: 0;
  background: var(--hud-wood);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font: 14px/1.3 var(--hud-body, Spectral, Georgia, serif);
}
.lib-radio-card:hover { background: var(--hud-wood2); }
.lib-radio-card[aria-pressed="true"] {
  background: var(--hud-wood2);
  box-shadow: inset 0 0 0 2px var(--hud-gilt);
}
.lib-radio-title { font-weight: 600; color: var(--hud-text); }
.lib-radio-card[aria-pressed="true"] .lib-radio-title { color: var(--hud-gilt); }
.lib-radio-sub { font-size: 13px; color: var(--hud-muted); }
.lib-excluded-line {
  margin: 0;
  font-size: 13px;
  color: var(--hud-muted);
  line-height: 1.4;
}
.lib-credit-line {
  margin: 0;
  font-size: 12.5px;
  color: var(--hud-muted);
  padding-top: 8px;
  border-top: 1px solid var(--hud-wood2);
}
.lib-credit-line a {
  color: var(--hud-gilt);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.lib-side-actions {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lib-side-actions .hud-btn {
  width: 100%;
  min-height: 44px;
  justify-content: center;
}
.lib-result-card {
  max-width: 560px;
  margin: 18px auto;
  padding: 24px 26px;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
  outline: 1px solid var(--hud-gilt-dim);
  outline-offset: -6px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  align-items: center;
  text-align: center;
}
.lib-result-thumb {
  width: 100%;
  max-width: 420px;
  aspect-ratio: 800 / 500;
  background: #24414d;
  border: 1px solid var(--hud-gilt-dim);
  display: block;
}
.lib-result-title {
  margin: 0;
  font: 700 22px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  color: var(--hud-gilt);
}
.lib-result-meta {
  margin: 0;
  font-size: 14px;
  color: var(--hud-text);
}
.lib-result-actions {
  display: flex;
  gap: 10px;
  justify-content: center;
  flex-wrap: wrap;
  width: 100%;
}
.lib-result-actions .hud-btn {
  min-width: 160px;
  min-height: 44px;
  justify-content: center;
}
.lib-guide-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.lib-guide-step {
  padding: 14px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.lib-guide-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font: 600 13.5px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  color: var(--hud-gilt);
}
.lib-guide-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--hud-gilt-dim);
  font: 700 12px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  flex: none;
}
.lib-guide-step p {
  margin: 0;
  font-size: 14px;
  color: var(--hud-text);
  line-height: 1.45;
}
.lib-guide-step a {
  color: var(--hud-gilt);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.lib-panel-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 22px;
  background: var(--hud-dock);
  border-top: 1px solid var(--hud-gilt-dim);
  flex-wrap: wrap;
}
.lib-center-btn {
  display: flex;
  justify-content: center;
}
.lib-center-btn .hud-btn {
  min-width: 190px;
  min-height: 44px;
  justify-content: center;
}

@media (max-width: 900px) {
  .import-page .create-topbar { flex-wrap: wrap; gap: 10px; padding: 10px 12px; }
  .import-page .create-topbar-left { flex: 1 1 100%; min-width: 0; }
  .lib-topbar-actions { width: 100%; justify-content: flex-end; gap: 8px; }
  .lib-topbar-file-btn { min-height: 44px; flex: 1 1 auto; justify-content: center; }
  .lib-canvas-stage.lib-inv-stage { height: auto; aspect-ratio: 800 / 520; }
  .lib-tab { padding: 0 2px; font-size: 12px; letter-spacing: 0.03em; }
  .lib-body { padding: 14px 12px; gap: 14px; }
  .lib-card-grid { grid-template-columns: 1fr; }
  .reg-cards-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .reg-cards-grid .lib-card-body { padding: 8px 10px 10px; }
  .reg-cards-grid .lib-card-name { font-size: 13.5px; }
  .reg-cards-grid .lib-card-meta { font-size: 11.5px; }
  .reg-continents { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .reg-cont-btn { min-height: 40px; font-size: 12px; padding: 4px 6px; }
  .reg-mode-panel { padding: 12px; gap: 10px; }
  .reg-mode-grid { grid-template-columns: 1fr; }
  .reg-mode-foot .hud-btn { width: 100%; min-height: 44px; }
  .lib-inv-bar { flex-direction: column; align-items: stretch; }
  .lib-inv-counts { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .lib-inv-actions .hud-btn { width: 100%; min-height: 44px; }
  .lib-split { grid-template-columns: 1fr; }
  .lib-side { border-left: 0; border-top: 1px solid var(--hud-gilt-dim); padding: 14px 12px; }
  .lib-flags-check { min-height: 44px; }
  .lib-guide-list { grid-template-columns: 1fr; }
  .lib-panel-footer { flex-direction: column; align-items: stretch; padding: 12px; }
  .lib-panel-footer .hud-btn { width: 100%; min-height: 44px; }
  .lib-result-card { margin: 4px 0; padding: 18px 14px; }
  .lib-result-actions { flex-direction: column; }
  .lib-result-actions .hud-btn { width: 100%; min-height: 44px; }
  .lib-error-row .hud-btn { width: 100%; min-height: 44px; }
}
`;
