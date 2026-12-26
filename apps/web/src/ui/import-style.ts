// Styles for the browser map importer wizard (spec 052 M3, FR-957..FR-962).
// Uses the HUD palette variables from core/hud-tokens.ts and matches the approved M3 mockups on desktop and 390 px phone.

export const IMPORT_CSS = `
.import-page {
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
.import-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.import-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: var(--hud-dock);
  border: 1px solid var(--hud-gilt-dim);
}
.import-step {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 40px;
  padding: 6px 8px;
  font: 600 12.5px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.1em;
  color: var(--hud-muted);
  border-bottom: 2px solid transparent;
  border-right: 1px solid var(--hud-wood2);
  text-align: center;
}
.import-step:last-child { border-right: 0; }
button.import-step {
  border-top: 0;
  border-left: 0;
  background: transparent;
  cursor: pointer;
}
button.import-step:hover { background: var(--hud-wood); }
.import-page button.import-step:focus-visible { outline-offset: -3px; }
.import-step.is-active {
  color: var(--hud-gilt);
  background: var(--hud-wood);
  border-bottom-color: var(--hud-gilt);
}
.import-step.is-done { color: var(--hud-verdigris); }
.import-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 24px;
  height: 22px;
  padding: 0 5px;
  font: 700 12px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0;
  border: 1px solid currentColor;
  flex: none;
}

.import-panel {
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
}
.import-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 0;
}
.import-main {
  padding: 20px 22px 22px;
  border-right: 1px solid var(--hud-gilt-dim);
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}
.import-side {
  padding: 20px;
  background: var(--hud-dock);
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.import-section-label {
  font: 600 12px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.14em;
  color: var(--hud-gilt);
  margin: 0;
}
.import-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.import-field label, .import-field-lbl {
  font-size: 13px;
  font-weight: 500;
  color: var(--hud-text);
}
.import-field-hint {
  font-size: 12px;
  color: var(--hud-muted);
  line-height: 1.35;
  margin: 0;
}
.import-row-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.import-file-drop {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-gilt-dim);
}
.import-file-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.import-file-name {
  font-weight: 600;
  color: var(--hud-text);
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.import-file-sub {
  font-size: 12.5px;
  color: var(--hud-muted);
}
.import-select {
  width: 100%;
  min-height: 40px;
  padding: 0 38px 0 14px;
  appearance: none;
  text-overflow: ellipsis;
  background-color: var(--hud-umber);
  background-image: linear-gradient(45deg, transparent 50%, var(--hud-gilt) 50%), linear-gradient(-45deg, transparent 50%, var(--hud-gilt) 50%);
  background-position: right 19px center, right 14px center;
  background-size: 5px 5px;
  background-repeat: no-repeat;
  color: var(--hud-text);
  border: 0;
  border-radius: 0;
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 14px/1.3 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
}
/* every box of the form starts its text at the same 14 px */
.import-page .hud-input { padding: 0 14px; }
.import-page a.hud-btn { justify-content: center; }
.import-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.import-choice {
  min-width: 0;
  min-height: 46px;
  padding: 4px 6px;
  border: 0;
  background: var(--hud-wood2);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 500 13px/1.2 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  text-align: center;
}
.import-choice[aria-pressed="true"] {
  background: var(--hud-gilt);
  color: var(--hud-on-gilt);
  box-shadow: none;
  font-weight: 600;
}
.import-choice-sub {
  font-size: 11px;
  opacity: 0.82;
}
.import-adv {
  border: 1px solid var(--hud-gilt-dim);
  background: var(--hud-umber);
}
.import-adv-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  cursor: pointer;
  list-style: none;
}
.import-adv-summary::-webkit-details-marker { display: none; }
.import-adv-title {
  font: 600 13px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.12em;
  color: var(--hud-gilt);
}
.import-adv-sub {
  font-size: 12px;
  color: var(--hud-muted);
  margin-top: 2px;
}
.import-adv-cue {
  font: 600 11.5px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.1em;
  color: var(--hud-gilt);
  white-space: nowrap;
  text-decoration: underline dotted var(--hud-gilt-dim);
  text-underline-offset: 3px;
}
.import-adv-body {
  padding: 14px;
  border-top: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.import-check-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 13.5px;
  cursor: pointer;
}
.import-check-row input {
  margin-top: 3px;
  accent-color: var(--hud-gilt);
  width: 16px;
  height: 16px;
  flex: none;
}
.import-summary-box {
  padding: 12px 14px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.import-summary-kv {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px 10px;
  font-size: 13px;
}
.import-summary-kv span:nth-child(odd) { color: var(--hud-muted); }
.import-summary-kv span:nth-child(even) { color: var(--hud-text); text-align: right; }
.import-cols-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.import-cols-table th {
  text-align: left;
  font: 600 11px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  color: var(--hud-muted);
  padding: 4px 6px 6px 0;
  border-bottom: 1px solid var(--hud-wood2);
}
.import-cols-table td {
  padding: 5px 6px 5px 0;
  border-bottom: 1px solid var(--hud-wood);
  color: var(--hud-text);
  vertical-align: top;
}
.import-cols-table td:first-child {
  font-family: monospace;
  color: var(--hud-gilt);
  white-space: nowrap;
}
.import-cols-table td:last-child { color: var(--hud-muted); }
.import-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  background: var(--hud-dock);
  border-top: 1px solid var(--hud-gilt-dim);
}
.import-footer-actions {
  display: flex;
  gap: 10px;
}
.import-alert {
  padding: 10px 14px;
  background: var(--hud-pill-bg);
  border: 1px solid var(--hud-pill-edge);
  color: var(--hud-ember);
  font-size: 13px;
}
.import-notice {
  padding: 10px 14px;
  background: var(--hud-ally-bg);
  border: 1px solid var(--hud-ally-edge);
  color: var(--hud-verdigris);
  font-size: 13px;
}
.import-gate {
  max-width: 520px;
  margin: 36px auto;
  padding: 28px 26px;
  text-align: center;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}
.import-gate-text {
  margin: 0;
  font-size: 14.5px;
  color: var(--hud-muted);
}

@media (max-width: 900px) {
  .import-page { padding: 10px 10px 24px; gap: 10px; }
  .import-step { flex-direction: column; gap: 3px; font-size: 10.5px; letter-spacing: 0.04em; padding: 6px 4px; }
  .import-step-num { min-width: 22px; height: 20px; font-size: 11px; }
  .import-grid { grid-template-columns: 1fr; }
  .import-main { border-right: 0; border-bottom: 1px solid var(--hud-gilt-dim); padding: 12px; gap: 14px; }
  .import-side { padding: 12px; }
  .import-row-2 { grid-template-columns: 1fr; gap: 12px; }
  .import-file-drop { flex-direction: column; align-items: stretch; padding: 12px; }
  .import-file-drop .hud-btn { width: 100%; }
  .import-select, .import-choice, .import-page .hud-btn, .import-page .hud-input { min-height: 44px; }
  .import-footer { flex-direction: column; align-items: stretch; padding: 12px; }
  .import-footer-actions { flex-direction: column; }
  .import-footer .hud-btn { width: 100%; }
}

/* Step 2: Prepare (FR-959, FR-960) */
.prep-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 390px;
  gap: 0;
}
.prep-stage {
  display: flex;
  flex-direction: column;
  background: var(--hud-umber);
  min-width: 0;
}
.prep-stage-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-wood2);
  flex-wrap: wrap;
}
.prep-map-title {
  font: 600 15px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  color: var(--hud-gilt);
}
.prep-map-stats { font-size: 12.5px; color: var(--hud-muted); }
.prep-map-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 512 / 464;
  overflow: hidden;
  background: #24414d;
}
.prep-map-wrap canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.prep-map-wrap.is-add { cursor: crosshair; }
.prep-pt {
  position: absolute;
  width: 32px;
  height: 32px;
  margin: -16px 0 0 -16px;
  border: 0;
  background: none;
  padding: 0;
  touch-action: none;
  cursor: grab;
  display: grid;
  place-items: center;
}
.prep-pt i {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--hud-text);
  color: var(--hud-on-gilt);
  font: 600 11px/1 var(--hud-body, Spectral, Georgia, serif);
  font-variant-numeric: lining-nums;
  font-style: normal;
  box-shadow: 0 0 0 2px var(--hud-umber);
}
.prep-pt.is-sel i {
  background: var(--hud-gilt);
  box-shadow: 0 0 0 2px var(--hud-umber), 0 0 0 4px var(--hud-gilt);
}
.prep-map-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  background: var(--hud-dock);
  border-top: 1px solid var(--hud-wood2);
  font-size: 12.5px;
  color: var(--hud-muted);
}
.prep-rail {
  position: relative;
  border-left: 1px solid var(--hud-gilt-dim);
  background: var(--hud-wood);
  min-height: 0;
  min-width: 0;
}
/* The rail takes the height of the map column; its content is out of flow so a long list never grows the page. */
.prep-rail-inner {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}
.prep-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-gilt-dim);
}
.prep-tab {
  min-height: 42px;
  padding: 0 4px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--hud-muted);
  font: 600 11.5px/1.1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  cursor: pointer;
}
.prep-tab[aria-selected="true"] {
  color: var(--hud-gilt);
  background: var(--hud-wood);
  border-bottom-color: var(--hud-gilt);
}
.prep-pane {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  min-height: 0;
  min-width: 0;
}
.prep-search-row { display: flex; gap: 6px; align-items: center; }
.prep-search-row .hud-input { min-height: 36px; font-size: 13px; }
.prep-bulk {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-gilt-dim);
}
.prep-bulk-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; }
.prep-bulk-count { color: var(--hud-gilt); font-weight: 600; }
.prep-bulk-controls { display: flex; gap: 6px; }
.prep-bulk-controls .import-select { min-height: 34px; font-size: 13px; flex: 1; min-width: 0; }
.prep-link-clear {
  border: 0;
  background: none;
  padding: 0;
  color: var(--hud-muted);
  font: 12px var(--hud-body, Spectral, Georgia, serif);
  text-decoration: underline;
  cursor: pointer;
}
.prep-link-clear:hover { color: var(--hud-text); }
.prep-list {
  flex: 1 1 auto;
  min-height: 180px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--hud-wood2);
}
.prep-window-scroll { position: relative; }
.prep-window-spacer { position: relative; width: 100%; flex: none; }
.prep-window-rows { position: absolute; top: 0; left: 0; right: 0; }
.prep-t-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 6px;
  border-bottom: 1px solid var(--hud-wood2);
  font-size: 13.5px;
  box-sizing: border-box;
}
.prep-t-row.is-sel { background: var(--hud-wood2); }
.prep-t-row.is-sea { opacity: 0.72; }
.prep-t-row input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--hud-gilt); flex: none; cursor: pointer; }
.prep-swatch { width: 12px; height: 12px; border-radius: 2px; flex: none; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5); }
.prep-inline-in {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 6px;
  background: transparent;
  border: 1px solid transparent;
  color: var(--hud-text);
  font: 13.5px var(--hud-body, Spectral, Georgia, serif);
}
.prep-inline-in:hover, .prep-inline-in:focus {
  background: var(--hud-umber);
  border-color: var(--hud-gilt-dim);
  outline: none;
}
.prep-t-fac {
  font-size: 12px;
  color: var(--hud-muted);
  max-width: 112px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prep-sea-tag {
  font-size: 11px;
  padding: 1px 6px;
  background: #17272e;
  border: 1px solid #3c6575;
  color: #9ec8d9;
  white-space: nowrap;
}
.prep-fac-tools { display: flex; gap: 8px; }
.prep-fac-tools .hud-btn { flex: 1; min-height: 34px; font-size: 12.5px; }
.prep-f-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 4px 6px;
  border-bottom: 1px solid var(--hud-wood2);
}
.prep-f-color {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--hud-gilt-dim);
  background: none;
  cursor: pointer;
  flex: none;
}
.prep-f-count { font-size: 12px; color: var(--hud-muted); white-space: nowrap; }
.prep-sea-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 2px 6px;
  border-bottom: 1px solid var(--hud-wood2);
}
.prep-sea-row.is-sel { background: var(--hud-wood2); }
.prep-sea-num {
  border: 0;
  background: none;
  color: var(--hud-gilt);
  font: 600 13px var(--hud-body, Spectral, Georgia, serif);
  min-width: 22px;
  cursor: pointer;
  padding: 4px;
}
.prep-sea-msg { margin: 0; font-size: 12.5px; color: var(--hud-muted); min-height: 19px; }
.prep-sea-msg.is-bad { color: var(--hud-ember); }
.prep-sea-two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.prep-warn-box {
  padding: 12px 18px;
  background: var(--hud-pill-bg);
  border-top: 1px solid var(--hud-pill-edge);
  color: var(--hud-ember);
  font-size: 13px;
}
.prep-warn-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.prep-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  background: var(--hud-dock);
  border-top: 1px solid var(--hud-gilt-dim);
  flex-wrap: wrap;
}
.prep-status { font-size: 13px; }
.prep-status.is-ok { color: var(--hud-verdigris); }
.prep-status.is-bad { color: var(--hud-ember); }
.prep-footer-actions { display: flex; gap: 10px; }

@media (max-width: 900px) {
  .prep-layout { grid-template-columns: 1fr; }
  .prep-rail { border-left: 0; border-top: 1px solid var(--hud-gilt-dim); }
  .prep-rail-inner { position: static; }
  .prep-pane { max-height: none; padding: 12px; }
  .prep-list { max-height: 300px; }
  .prep-f-row, .prep-sea-row { min-height: 44px; }
  .prep-tab { min-height: 44px; font-size: 11px; }
  .prep-footer { flex-direction: column; align-items: stretch; padding: 12px; }
  .prep-footer-actions { flex-direction: column; }
  .prep-footer .hud-btn { width: 100%; }
}

/* Step 3: Convert, preview, notices and errors (FR-961, FR-962, FR-966) */
.conv-center-card {
  max-width: 560px;
  margin: 24px auto;
  padding: 24px 26px;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
  outline: 1px solid var(--hud-gilt-dim);
  outline-offset: -6px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.conv-card-h2 {
  margin: 0;
  font: 700 20px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  color: var(--hud-gilt);
}
.conv-prog-track {
  height: 6px;
  background: var(--hud-wood2);
  border: 1px solid var(--hud-gilt-dim);
  overflow: hidden;
}
.conv-prog-fill { height: 100%; width: 10%; background: var(--hud-gilt); transition: width 0.2s ease; }
.conv-prog-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 13.5px; }
.conv-prog-pct { color: var(--hud-gilt); font-weight: 600; flex: none; }
.conv-stage-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.conv-stage-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  font-size: 13.5px;
}
.conv-stage-list li.is-done { color: var(--hud-verdigris); border-color: var(--hud-ally-edge); background: var(--hud-ally-bg); }
.conv-stage-list li.is-active { color: var(--hud-gilt); border-color: var(--hud-gilt-dim); }
.conv-stage-list li.is-wait { color: var(--hud-muted); }
.conv-stage-dot { width: 20px; text-align: center; flex: none; font-weight: 700; font-size: 12px; }
.conv-card-actions { display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }

.conv-prev-layout { display: grid; grid-template-columns: minmax(0, 1fr) 370px; gap: 0; }
.conv-prev-map { background: var(--hud-umber); display: flex; flex-direction: column; min-width: 0; }
.conv-prev-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-wood2);
  font-size: 13px;
}
.conv-prev-foot { border-top: 1px solid var(--hud-wood2); border-bottom: 0; }
.conv-canvas-box { position: relative; width: 100%; aspect-ratio: 512 / 464; background: #24414d; overflow: hidden; }
.conv-canvas-box canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: pointer; }
.conv-prev-side {
  border-left: 1px solid var(--hud-gilt-dim);
  background: var(--hud-dock);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.conv-stat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.conv-stat-card {
  padding: 8px 10px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.conv-stat-k { font: 600 10.5px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; color: var(--hud-muted); }
.conv-stat-v { font: 700 17px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif); color: var(--hud-gilt); }
.conv-notice-box {
  padding: 12px 14px;
  background: var(--hud-warn-bg, #261d11);
  border: 1px solid var(--hud-warn-edge, #c79844);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.conv-notice-title { font: 700 12.5px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.12em; color: var(--hud-gilt); }
.conv-notice-list { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--hud-text); }
.conv-quota-line {
  padding: 10px 12px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  font-size: 12.5px;
  color: var(--hud-muted);
}
.conv-prev-actions { margin-top: auto; display: flex; flex-direction: column; gap: 8px; }
.conv-prev-actions .hud-btn { width: 100%; min-height: 42px; }

.conv-err-card {
  max-width: 640px;
  margin: 20px auto;
  padding: 22px 24px;
  background: var(--hud-pill-bg);
  border: 1px solid var(--hud-pill-edge);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.conv-err-title { margin: 0; font: 700 20px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.08em; color: var(--hud-ember); }
.conv-err-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.conv-err-list li {
  padding: 10px 12px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-pill-edge);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.conv-err-list strong { font-size: 14px; color: var(--hud-ember); }
.conv-err-list span { font-size: 13px; color: var(--hud-text); }

@media (max-width: 900px) {
  .conv-center-card, .conv-err-card { margin: 6px 0; padding: 14px; }
  .conv-prev-layout { grid-template-columns: 1fr; }
  .conv-prev-side { border-left: 0; border-top: 1px solid var(--hud-gilt-dim); padding: 14px; }
  .conv-card-actions { flex-direction: column; }
  .conv-card-actions .hud-btn { width: 100%; }
}

/* Flag picker, badges & separate banners (spec 052 M4, FR-978..FR-981) */
.prep-auto-btn { width: 100%; min-height: 34px; font-size: 12.5px; }
.prep-auto-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  background: var(--hud-ally-bg);
  border: 1px solid var(--hud-ally-edge);
  color: var(--hud-verdigris);
  font-size: 12.5px;
}
.prep-auto-bar.is-err {
  background: var(--hud-pill-bg);
  border-color: var(--hud-pill-edge);
  color: var(--hud-ember);
}
.prep-flag-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--hud-muted);
}
.prep-filter-pills { display: flex; gap: 4px; flex-wrap: wrap; }
.prep-filter-pill {
  min-height: 24px;
  padding: 0 8px;
  border: 0;
  background: var(--hud-umber);
  color: var(--hud-muted);
  box-shadow: inset 0 0 0 1px var(--hud-wood2);
  font: 500 11.5px/1 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
}
.prep-filter-pill[aria-pressed="true"] {
  background: var(--hud-wood2);
  color: var(--hud-gilt);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
}
.prep-f-item {
  border-bottom: 1px solid var(--hud-wood2);
  padding: 5px 4px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.prep-f-row { border-bottom: 0; padding: 0 2px; min-height: 32px; gap: 7px; }
.prep-f-color { width: 22px; height: 22px; }
.prep-flag-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 26px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  flex: none;
}
.prep-flag-btn:hover .flag-empty-slot { border-color: var(--hud-gilt); color: var(--hud-gilt); }
.prep-flag-btn:hover .hud-flag-frame { filter: brightness(1.1); }
.flag-empty-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 20px;
  border: 1px dashed var(--hud-gilt-dim);
  border-radius: 3px;
  background: var(--hud-umber);
  color: var(--hud-muted);
  font: 600 13px/1 var(--hud-body, Spectral, Georgia, serif);
}
.hud-flag-frame {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 20px;
  border: 2px solid transparent;
  border-radius: 3px;
  background: var(--hud-umber);
  overflow: hidden;
  flex: none;
}
.hud-flag-frame canvas, .hud-flag-frame img {
  display: block;
  width: 24px;
  height: 16px;
  object-fit: contain;
}
.hud-flag-frame.is-lg { width: 52px; height: 36px; }
.hud-flag-frame.is-lg canvas, .hud-flag-frame.is-lg img { width: 48px; height: 32px; }
.hud-swatch-aligned {
  display: inline-block;
  width: 28px;
  height: 20px;
  border-radius: 3px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
}
.hud-swatch-aligned.is-lg { width: 52px; height: 36px; }
.prep-f-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-left: 65px;
  flex-wrap: wrap;
}
.prep-f-badges { display: flex; gap: 6px; flex-wrap: wrap; }
.flag-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  font-size: 11.5px;
  line-height: 1.25;
}
.flag-badge.is-red {
  background: var(--hud-pill-bg);
  border: 1px solid var(--hud-pill-edge);
  color: var(--hud-ember);
}
.flag-badge.is-amber {
  background: var(--hud-warn-bg, #261d11);
  border: 1px solid var(--hud-warn-edge, #c79844);
  color: var(--hud-warn-text, #e8be6b);
}
.flag-badge.is-shared {
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  color: var(--hud-muted);
}
.prep-f-meta-actions { display: flex; align-items: center; gap: 8px; }
.prep-link-btn {
  border: 0;
  background: none;
  padding: 0;
  color: var(--hud-muted);
  font: 12px var(--hud-body, Spectral, Georgia, serif);
  text-decoration: underline;
  cursor: pointer;
}
.prep-link-btn:hover { color: var(--hud-text); }
.prep-link-btn.is-danger { color: var(--hud-ember); }
.prep-link-btn.is-ok { color: var(--hud-verdigris); }

.prep-flag-err-box {
  padding: 12px 18px;
  background: var(--hud-pill-bg);
  border-top: 1px solid var(--hud-pill-edge);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.prep-flag-err-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.prep-flag-err-title {
  font: 700 13px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  color: var(--hud-ember);
  margin: 0;
}
.prep-flag-err-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: var(--hud-text);
}
.prep-flag-err-list strong { color: var(--hud-ember); font-weight: 600; }

.prep-flag-warn-box {
  padding: 12px 18px;
  background: var(--hud-warn-bg, #261d11);
  border-top: 1px solid var(--hud-warn-edge, #c79844);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.prep-flag-warn-title {
  font: 700 13px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  color: var(--hud-warn-text, #e8be6b);
  margin: 0;
}
.prep-flag-warn-text { margin: 0; font-size: 13px; color: var(--hud-text); }
.prep-flag-warn-list {
  margin: 2px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12.5px;
  color: var(--hud-muted);
}

.flag-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(8, 6, 4, 0.78);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 28px 16px;
  z-index: 40;
  overflow-y: auto;
}
.flag-modal {
  width: 100%;
  max-width: 680px;
  background: var(--hud-wood);
  border: 1px solid var(--hud-gilt);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.7);
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.flag-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-gilt-dim);
}
.flag-modal-title {
  margin: 0;
  font: 700 18px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  color: var(--hud-gilt);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.flag-modal-close {
  width: 34px;
  height: 34px;
  border: 0;
  background: var(--hud-wood2);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 600 18px/1 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
  flex: none;
}
.flag-modal-close:hover { box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.flag-preview-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 16px;
  background: var(--hud-umber);
  border-bottom: 1px solid var(--hud-wood2);
  flex-wrap: wrap;
}
.flag-preview-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
.flag-preview-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.flag-preview-name { font-weight: 600; font-size: 14px; color: var(--hud-text); }
.flag-preview-sub { font-size: 12.5px; color: var(--hud-muted); }
.flag-preview-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.flag-share-box {
  padding: 10px 16px;
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-wood2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.flag-share-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--hud-muted);
}
.flag-share-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  max-height: 128px;
  overflow-y: auto;
}
.flag-share-opt {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  font-size: 12.5px;
  cursor: pointer;
  min-width: 0;
}
.flag-share-opt span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.flag-share-opt input { accent-color: var(--hud-gilt); flex: none; }
.flag-src-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: var(--hud-dock);
  border-bottom: 1px solid var(--hud-gilt-dim);
}
.flag-src-tab {
  min-height: 40px;
  padding: 4px 6px;
  border: 0;
  border-right: 1px solid var(--hud-wood2);
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--hud-muted);
  font: 600 12px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.06em;
  cursor: pointer;
  text-align: center;
}
.flag-src-tab:last-child { border-right: 0; }
.flag-src-tab:hover { color: var(--hud-text); background: var(--hud-wood); }
.flag-src-tab[aria-selected="true"] {
  color: var(--hud-gilt);
  background: var(--hud-wood);
  border-bottom-color: var(--hud-gilt);
}
.flag-modal-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 290px;
}
.flag-field { display: flex; flex-direction: column; gap: 5px; }
.flag-field label { font-size: 13px; color: var(--hud-text); font-weight: 500; }
.flag-hint { margin: 0; font-size: 12.5px; color: var(--hud-muted); }
.flag-cat-controls { display: flex; gap: 8px; flex-wrap: wrap; }
.flag-cat-controls .hud-input { flex: 1; min-width: 150px; min-height: 36px; }
.flag-reused-strip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
}
.flag-reused-label { font-size: 12px; color: var(--hud-muted); }
.flag-reused-list { display: flex; gap: 6px; flex-wrap: wrap; max-height: 76px; overflow-y: auto; }
.flag-reused-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 0;
  background: var(--hud-wood2);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 12px/1 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
}
.flag-reused-chip:hover { box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.flag-reused-chip canvas, .flag-reused-chip img { width: 20px; height: 13px; object-fit: contain; display: block; }
.flag-cat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  max-height: 250px;
  overflow-y: auto;
  padding-right: 2px;
}
.flag-cat-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 8px 6px;
  border: 0;
  background: var(--hud-umber);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-wood2);
  font: 12.5px/1.2 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
  text-align: center;
  min-width: 0;
}
.flag-cat-card:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); }
.flag-cat-card[aria-pressed="true"] { background: var(--hud-wood2); box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.flag-cat-card:disabled { opacity: 0.42; cursor: not-allowed; }
.flag-cat-card img { width: 52px; height: 34px; object-fit: contain; display: block; background: rgba(0, 0, 0, 0.22); }
.flag-cat-name { font-size: 12.5px; line-height: 1.2; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.flag-cat-country { font-size: 10.5px; line-height: 1.1; width: 100%; text-align: center; color: var(--hud-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.flag-loading-box { display: flex; flex-direction: column; gap: 10px; padding: 4px 0; }
.flag-loading-text { margin: 0; font-size: 13px; color: var(--hud-gilt); }
.flag-skel-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.flag-skel-cell { height: 68px; background: var(--hud-umber); border: 1px solid var(--hud-wood2); opacity: 0.7; }
.flag-file-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-gilt-dim);
  flex-wrap: wrap;
}
.flag-file-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.flag-file-name { font-size: 13.5px; font-weight: 600; color: var(--hud-text); overflow-wrap: anywhere; }
.flag-file-sub { font-size: 12px; color: var(--hud-muted); }
.flag-choice-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.flag-choice-btn {
  min-height: 38px;
  padding: 6px 8px;
  border: 0;
  background: var(--hud-umber);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 500 13px/1.2 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
}
.flag-choice-btn[aria-pressed="true"] {
  background: var(--hud-gilt);
  color: var(--hud-on-gilt);
  box-shadow: none;
  font-weight: 600;
}
.flag-check-row {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 8px;
  font-size: 13.5px;
  color: var(--hud-text);
  cursor: pointer;
}
.flag-check-row input { width: 16px; height: 16px; accent-color: var(--hud-gilt); flex: none; }
.flag-inline-err {
  padding: 10px 12px;
  background: var(--hud-pill-bg);
  border: 1px solid var(--hud-pill-edge);
  color: var(--hud-ember);
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.flag-inline-warn {
  padding: 10px 12px;
  background: var(--hud-warn-bg, #261d11);
  border: 1px solid var(--hud-warn-edge, #c79844);
  color: var(--hud-warn-text, #e8be6b);
  font-size: 12.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.stripe-patterns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.stripe-pat-btn {
  min-height: 34px;
  padding: 4px 6px;
  border: 0;
  background: var(--hud-umber);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-wood2);
  font: 12.5px/1.15 var(--hud-body, Spectral, Georgia, serif);
  cursor: pointer;
}
.stripe-pat-btn[aria-pressed="true"] {
  background: var(--hud-gilt);
  color: var(--hud-on-gilt);
  box-shadow: none;
  font-weight: 600;
}
.stripe-colors-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.stripe-color-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
  font-size: 12.5px;
}
.stripe-color-box input[type="color"] {
  width: 28px;
  height: 24px;
  border: 1px solid var(--hud-gilt-dim);
  padding: 0;
  background: none;
  cursor: pointer;
}
.flag-modal-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  background: var(--hud-dock);
  border-top: 1px solid var(--hud-gilt-dim);
  flex-wrap: wrap;
}

@media (max-width: 900px) {
  .prep-f-meta { padding-left: 0; }
  .prep-flag-err-box, .prep-flag-warn-box { padding: 12px; }
  .prep-flag-err-head .hud-btn { width: 100%; min-height: 40px; }
  .flag-modal-backdrop { padding: 8px; }
  .flag-src-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .flag-src-tab:nth-child(2) { border-right: 0; }
  .flag-src-tab:nth-child(1), .flag-src-tab:nth-child(2) { border-bottom: 1px solid var(--hud-wood2); }
  .flag-src-tab[aria-selected="true"] { border-bottom: 2px solid var(--hud-gilt); }
  .flag-cat-grid, .flag-skel-grid, .flag-share-grid, .stripe-patterns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stripe-colors-row { grid-template-columns: 1fr; }
  .flag-modal-foot { flex-direction: column; align-items: stretch; }
  .flag-modal-foot .hud-btn { width: 100%; min-height: 42px; }
}
`;
