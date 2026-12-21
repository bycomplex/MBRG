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
  font: 600 12.5px/1.15 var(--hud-display);
  letter-spacing: 0.1em;
  color: var(--hud-muted);
  border-bottom: 2px solid transparent;
  border-right: 1px solid var(--hud-wood2);
  text-align: center;
}
.import-step:last-child { border-right: 0; }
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
  width: 20px;
  height: 20px;
  font: 700 11px/1 var(--hud-body);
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
  font: 600 12px/1.2 var(--hud-display);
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
  padding: 14px 16px;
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
  padding: 0 12px;
  background: var(--hud-umber);
  color: var(--hud-text);
  border: 0;
  border-radius: 0;
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 14px/1.3 var(--hud-body);
  cursor: pointer;
}
.import-choices {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.import-choice {
  flex: 1 1 0;
  min-width: 0;
  min-height: 42px;
  padding: 4px 8px;
  border: 0;
  background: var(--hud-wood2);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 500 13px/1.2 var(--hud-body);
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
  font: 600 13px/1.2 var(--hud-display);
  letter-spacing: 0.12em;
  color: var(--hud-gilt);
}
.import-adv-sub {
  font-size: 12px;
  color: var(--hud-muted);
  margin-top: 2px;
}
.import-adv-cue {
  font: 600 11.5px/1 var(--hud-display);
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
  font: 600 11px/1.2 var(--hud-display);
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
  .import-step-num { width: 18px; height: 18px; font-size: 10px; }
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
`;
