// Stylesheet of the start menu landing (spec 030 FR-611..FR-616, NFR-141).
// Lives apart from live-panel-style.ts so concurrent HUD panel changes (spec 031) rebase cleanly.
// Uses only --hud-* tokens and black rgba shadows; layout follows data-layout (no width media queries).
export const LANDING_CSS = `
.landing {
  position: fixed;
  inset: 0;
  overflow-x: hidden;
  overflow-y: auto;
  background: var(--hud-umber);
  color: var(--hud-text);
  font: 15px/1.5 var(--hud-body, Spectral, Georgia, serif);
}
.landing * { box-sizing: border-box; }
.landing [hidden] { display: none !important; }
.landing :focus-visible { outline: 2px solid var(--hud-gilt); outline-offset: 2px; }

/* Full-bleed static mid-round atlas on the right, veiled softly into the dark umber backdrop. */
.landing-atlas {
  position: fixed;
  inset: 0;
  pointer-events: none;
  background-repeat: no-repeat;
  background-size: cover;
  background-position: 54% 48%;
  z-index: 0;
}
/* Create-screen stacked backdrop layers: subtle crossfade when switching selected map (disabled by reduced-motion). */
.create-bg-layer {
  background-position: 72% center;
  opacity: 0;
  transition: opacity 280ms ease;
}
.create-bg-layer.is-active {
  opacity: 0.72;
}
.landing-veil {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  background:
    linear-gradient(90deg, var(--hud-umber) 0%, var(--hud-umber) 29%, rgba(0, 0, 0, 0.72) 48%, rgba(0, 0, 0, 0.22) 74%, rgba(0, 0, 0, 0.42) 100%),
    linear-gradient(180deg, rgba(0, 0, 0, 0.55) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 78%, rgba(0, 0, 0, 0.62) 100%);
}
/* Create-screen veil: solid dark from the left edge past the panel center so the map shows only on the right. */
.create-veil {
  background:
    linear-gradient(90deg, var(--hud-umber) 0%, var(--hud-umber) 54%, rgba(0, 0, 0, 0.55) 74%, rgba(0, 0, 0, 0.30) 100%),
    linear-gradient(180deg, rgba(0, 0, 0, 0.45) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 80%, rgba(0, 0, 0, 0.55) 100%);
}

/* Main shell: anchored left console on desktop, clean stacked column on phone. */
.landing-shell {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 100%;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 24px 48px 32px;
}

.landing-console {
  width: 100%;
  max-width: 590px;
  margin: auto 0;
  padding: 24px 0;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.landing-brand {
  display: flex;
  align-items: center;
  gap: 20px;
}
.landing-logo {
  width: 62px;
  height: 70px;
  flex: none;
  display: block;
}
.landing-wordmark {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.landing-title {
  margin: 0;
  font: 700 54px/0.96 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.085em;
  color: var(--hud-text);
}
.landing-subtitle {
  display: inline-block;
  align-self: flex-start;
  font: 600 11px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.24em;
  color: var(--hud-gilt);
}

.landing-pitch {
  margin: 0;
  font: 400 17px/1.45 var(--hud-body, Spectral, Georgia, serif);
  color: var(--hud-text);
  max-width: 520px;
}

/* Unified entry console card (impeccable direction, sharp 0px corners). */
.landing-entry {
  position: relative;
  padding: 0;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
  backdrop-filter: blur(6px);
}
.landing-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid var(--hud-gilt-dim);
  background: var(--hud-dock);
}
.landing-tab {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 12px;
  font: 600 12px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.14em;
  color: var(--hud-muted);
  text-decoration: none;
  border-bottom: 2px solid transparent;
}
.landing-tab:hover {
  color: var(--hud-text);
  background: var(--hud-wood);
}
.landing-tab.active {
  color: var(--hud-gilt);
  background: var(--hud-wood);
  border-bottom-color: var(--hud-gilt);
}
.landing-entry-body {
  padding: 18px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.landing-entry-hint {
  display: block;
  font: 500 13px/1.25 var(--hud-body, Spectral, Georgia, serif);
  color: var(--hud-muted);
  cursor: pointer;
}
.landing-entry .hud-form {
  margin-top: 0;
  gap: 10px;
  flex-wrap: nowrap;
}
.landing-entry .hud-input {
  min-height: 44px;
  padding: 0 14px;
  font-size: 14px;
}
.landing-entry .hud-input::placeholder {
  color: var(--hud-muted);
  opacity: 0.82;
}
.landing-entry .hud-btn.primary {
  min-height: 44px;
  padding: 0 20px;
  font: 600 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.14em;
}
.landing-entry .hud-messages:not(:empty) {
  margin-top: 2px;
}

.landing-divider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 6px 0 2px;
  color: var(--hud-muted);
  font: italic 12px/1.2 var(--hud-body, Spectral, Georgia, serif);
}
.landing-divider::before,
.landing-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--hud-wood2);
}

.landing-create-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  background: var(--hud-umber);
  border: 1px solid var(--hud-wood2);
}
.landing-create-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.landing-create-title {
  font: 600 14px/1.25 var(--hud-body, Spectral, Georgia, serif);
  color: var(--hud-text);
}
.landing-create-sub {
  font-size: 12px;
  color: var(--hud-muted);
}
.landing-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 16px;
  font: 600 12px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.14em;
  text-decoration: none;
  background: var(--hud-wood);
  color: var(--hud-gilt);
  border: 0;
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  cursor: pointer;
  white-space: nowrap;
}
.landing-toggle:hover {
  background: var(--hud-wood2);
  box-shadow: inset 0 0 0 1px var(--hud-gilt);
}

/* 3 concise rule columns below the console card. */
.landing-rules {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  padding-top: 4px;
}
.landing-rule-title {
  font: 600 11px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.12em;
  color: var(--hud-gilt);
  margin-bottom: 4px;
}
.landing-rule-text {
  font-size: 13px;
  line-height: 1.35;
  color: var(--hud-muted);
}

/* Dedicated Create Match screen (spec 046 FR-795..FR-798): vertically centered on desktop, sharp 0px cartographic atlas catalog + config rail. */
.create-page {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 28px 32px 36px;
  gap: 14px;
}
.create-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 16px;
  background: var(--hud-dock);
  border: 1px solid var(--hud-gilt-dim);
}
.create-topbar-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.create-back {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 12px;
  background: var(--hud-wood);
  color: var(--hud-muted);
  text-decoration: none;
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 600 12px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.1em;
  white-space: nowrap;
}
.create-back:hover {
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt);
}
.create-heading {
  margin: 0;
  font: 700 24px/1.1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.1em;
  color: var(--hud-gilt);
}
.create-page .hud-create {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}
.create-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
  gap: 0;
  border: 1px solid var(--hud-gilt-dim);
  background: var(--hud-panel);
  backdrop-filter: blur(6px);
}
.create-catalog {
  padding: 18px 20px 20px;
  border-right: 1px solid var(--hud-gilt-dim);
  min-width: 0;
}
.create-catalog-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.create-catalog-label {
  font: 600 12px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.14em;
  color: var(--hud-muted);
}
.create-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.create-card {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 0;
  text-align: left;
  background: var(--hud-wood);
  color: var(--hud-text);
  border: 1px solid var(--hud-gilt-dim);
  cursor: pointer;
  font: inherit;
}
.create-card:hover {
  background: var(--hud-wood2);
}
.create-card[aria-pressed="true"] {
  background: var(--hud-wood2);
  border-color: var(--hud-gilt);
  box-shadow: inset 0 0 0 1px var(--hud-gilt);
}
.create-card[aria-pressed="true"]::before,
.create-card[aria-pressed="true"]::after {
  content: '';
  position: absolute;
  width: 10px;
  height: 10px;
  pointer-events: none;
  z-index: 2;
}
.create-card[aria-pressed="true"]::before {
  top: 4px;
  left: 4px;
  border-top: 2px solid var(--hud-gilt);
  border-left: 2px solid var(--hud-gilt);
}
.create-card[aria-pressed="true"]::after {
  bottom: 4px;
  right: 4px;
  border-bottom: 2px solid var(--hud-gilt);
  border-right: 2px solid var(--hud-gilt);
}
.create-thumb {
  position: relative;
  height: 108px;
  background-color: var(--hud-umber);
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  border-bottom: 1px solid var(--hud-wood2);
  overflow: hidden;
  transition: opacity 200ms ease;
}
.create-thumb[data-thumb-state="loading"] {
  background-color: var(--hud-umber);
}
.create-thumb[data-thumb-state="fallback"]::after {
  content: '';
  position: absolute;
  inset: 10px;
  border: 1px solid var(--hud-wood2);
  pointer-events: none;
}
.create-card-info {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.create-card-name {
  font: 600 15px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.04em;
  color: var(--hud-text);
}
.create-card[aria-pressed="true"] .create-card-name {
  color: var(--hud-gilt);
}
.create-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  color: var(--hud-muted);
}
.create-rail {
  padding: 18px 20px 20px;
  background: var(--hud-dock);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
}
.create-rail-top {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.create-selected {
  padding: 10px 12px;
  background: var(--hud-wood);
  border: 1px solid var(--hud-gilt-dim);
}
.create-selected-name {
  font: 600 16px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif);
  color: var(--hud-gilt);
}
.create-selected-stats {
  margin-top: 3px;
  font-size: 12px;
  color: var(--hud-muted);
}
.create-rail .hud-choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.create-rail .hud-choice {
  padding: 0 6px;
  min-height: 38px;
}
.create-submit {
  width: 100%;
  min-height: 44px;
  font: 700 14px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.14em;
}

/* Footer row: dev-only links on left, static atlas plate caption on right. */
.landing-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.landing-footer .hud-tools {
  margin-top: 0;
}
.landing-badge {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  padding: 8px 16px;
  background: var(--hud-panel);
  border: 1px solid var(--hud-gilt-dim);
  backdrop-filter: blur(6px);
}
.landing-badge-caption {
  font: 500 13px/1.25 var(--hud-body, Spectral, Georgia, serif);
  color: var(--hud-text);
}

/* Desktop fine-tuning (>= 1024px) */
.hud[data-layout="desk"] .landing-entry .hud-input {
  min-width: 0;
}
.hud[data-layout="desk"] .create-page {
  height: 100%;
  max-height: 100%;
  overflow: hidden;
  padding: 20px 32px;
}
.hud[data-layout="desk"] .create-topbar {
  flex: none;
}
.hud[data-layout="desk"] .create-page .hud-create {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.hud[data-layout="desk"] .create-page .hud-create > div:first-child {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.hud[data-layout="desk"] .create-layout {
  flex: 0 1 auto;
  min-height: 0;
  max-height: 100%;
  overflow: hidden;
}
.hud[data-layout="desk"] .create-catalog {
  overflow-y: auto;
  min-height: 0;
}
.hud[data-layout="desk"] .create-rail {
  overflow-y: auto;
  min-height: 0;
}

/* Phone layout (< 1024px): visible map crest on top, stronger dark veil over copy, tight vertical rhythm, 44px+ targets (spec 046 FR-793). */
.hud[data-layout="phone"] .landing-atlas {
  position: absolute;
  inset: 0 0 auto 0;
  height: 240px;
  background-position: 62% 44%;
}
.hud[data-layout="phone"] .landing-veil {
  position: absolute;
  inset: 0 0 auto 0;
  height: 240px;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.35) 0%, rgba(0, 0, 0, 0.55) 45%, var(--hud-umber) 84%, var(--hud-umber) 100%);
}
.hud[data-layout="phone"] .landing-shell {
  padding: 16px 16px 20px;
  gap: 18px;
  justify-content: flex-start;
  min-height: auto;
}
.hud[data-layout="phone"] .landing-console {
  margin: 96px 0 0;
  padding: 0;
  gap: 16px;
  max-width: none;
}
.hud[data-layout="phone"] .create-page {
  justify-content: flex-start;
  padding: 12px 12px 24px;
  gap: 12px;
}
.hud[data-layout="phone"] .create-page .create-topbar {
  padding: 10px 12px;
  flex-wrap: wrap;
  gap: 8px 10px;
}
.hud[data-layout="phone"] .create-page .create-topbar-left {
  flex: 1 1 auto;
  min-width: 0;
  gap: 8px;
}
.hud[data-layout="phone"] .create-page .create-back {
  min-height: 44px;
  padding: 0 10px;
  flex: none;
}
.hud[data-layout="phone"] .create-page .create-heading {
  font-size: 16px;
  letter-spacing: 0.06em;
  line-height: 1.2;
  min-width: 0;
}
.hud[data-layout="phone"] .create-page .create-topbar .account {
  flex: none;
  margin-left: auto;
}
.hud[data-layout="phone"] .create-page .create-topbar .account-chip {
  max-width: 112px;
  min-height: 40px;
}
.hud[data-layout="phone"] .create-page .create-topbar .account-signin {
  min-height: 40px;
  padding: 0 10px;
  font-size: 11px;
  letter-spacing: 0.08em;
}
.hud[data-layout="phone"] .create-layout {
  grid-template-columns: minmax(0, 1fr);
}
.hud[data-layout="phone"] .create-catalog {
  border-right: 0;
  border-bottom: 1px solid var(--hud-gilt-dim);
  padding: 12px;
}
.hud[data-layout="phone"] .create-grid {
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.hud[data-layout="phone"] .create-card {
  flex-direction: row;
  align-items: stretch;
}
.hud[data-layout="phone"] .create-thumb {
  width: 108px;
  height: auto;
  min-height: 76px;
  flex: none;
  border-bottom: 0;
  border-right: 1px solid var(--hud-wood2);
}
.hud[data-layout="phone"] .create-rail {
  padding: 12px;
  gap: 12px;
}
.hud[data-layout="phone"] .create-rail .hud-choice {
  min-height: 44px;
}
.hud[data-layout="phone"] .landing-brand {
  gap: 14px;
}
.hud[data-layout="phone"] .landing-logo {
  width: 50px;
  height: 56px;
}
.hud[data-layout="phone"] .landing-title {
  font-size: clamp(24px, 7.6vw, 34px);
  letter-spacing: 0.06em;
}
.hud[data-layout="phone"] .landing-subtitle {
  font-size: 10px;
  letter-spacing: 0.18em;
}
.hud[data-layout="phone"] .landing-pitch {
  font-size: 16px;
}
.hud[data-layout="phone"] .landing-entry {
  padding: 0;
}
.hud[data-layout="phone"] .landing-entry-body {
  padding: 14px;
}
.hud[data-layout="phone"] .landing-create-box {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
.hud[data-layout="phone"] .landing-rules {
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.hud[data-layout="phone"] .landing-entry .hud-form {
  flex-direction: column;
}
.hud[data-layout="phone"] .landing-entry .hud-input,
.hud[data-layout="phone"] .landing-entry .hud-btn.primary,
.hud[data-layout="phone"] .landing-toggle {
  width: 100%;
  min-width: 0;
  min-height: 44px;
}
.hud[data-layout="phone"] .landing-footer {
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
}
.hud[data-layout="phone"] .landing-badge {
  margin-left: 0;
}

@media (prefers-reduced-motion: reduce) {
  .landing *, .landing *::before, .landing *::after {
    animation: none !important;
    transition: none !important;
  }
}
`;
