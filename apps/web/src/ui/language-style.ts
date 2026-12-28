// Stylesheet of the shared language selector component: matches the approved mockup with --hud-* tokens only,
// black rgba shadows, data-layout phone sizing (no width media queries), and >= 40 px touch targets.
export const LANGUAGE_CSS = `
.lang-wrap {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
}
.lang-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 40px;
  min-width: 40px;
  padding: 0 11px;
  border: 0;
  border-radius: 0;
  background: var(--hud-wood);
  color: var(--hud-text);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim);
  font: 600 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif);
  letter-spacing: 0.08em;
  cursor: pointer;
  white-space: nowrap;
}
.lang-trigger:hover,
.lang-trigger[aria-expanded="true"] {
  color: var(--hud-gilt);
  box-shadow: inset 0 0 0 1px var(--hud-gilt);
  background: var(--hud-wood2);
}
.lang-trigger:focus-visible {
  outline: 2px solid var(--hud-gilt);
  outline-offset: 2px;
}
.lang-icon {
  width: 15px;
  height: 15px;
  flex: none;
  color: var(--hud-gilt);
}
.lang-caret {
  width: 10px;
  height: 10px;
  flex: none;
  color: var(--hud-muted);
  transition: transform 140ms ease;
}
.lang-trigger[aria-expanded="true"] .lang-caret {
  transform: rotate(180deg);
  color: var(--hud-gilt);
}
.lang-label-short {
  display: none;
}

/* Compact variant for the 52 px / 50 px viewer, lobby and profile headers (>= 40 px touch target). */
.lang-wrap.is-compact .lang-trigger {
  min-height: 40px;
  padding: 0 9px;
  gap: 5px;
  font-size: 12px;
  background: var(--hud-umber);
}
.lang-wrap.is-compact .lang-icon {
  width: 14px;
  height: 14px;
}

.lang-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 40;
  min-width: 148px;
  display: flex;
  flex-direction: column;
  background: var(--hud-dock);
  box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 10px 28px rgba(0, 0, 0, 0.65);
}
.lang-menu[hidden] {
  display: none;
}
.lang-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--hud-text);
  font: 500 14px/1 var(--hud-body, Spectral, Georgia, serif);
  text-align: left;
  cursor: pointer;
}
.lang-option:hover,
.lang-option:focus-visible {
  background: var(--hud-wood);
  color: var(--hud-gilt);
}
.lang-option:focus-visible {
  outline: 2px solid var(--hud-gilt);
  outline-offset: -2px;
}
.lang-option[aria-checked="true"] {
  color: var(--hud-gilt);
  font-weight: 600;
}
.lang-check {
  width: 14px;
  height: 14px;
  flex: none;
  visibility: hidden;
  color: var(--hud-gilt);
}
.lang-option[aria-checked="true"] .lang-check {
  visibility: visible;
}

/* Shared header helper groups */
.landing-top-utils {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex: none;
}
.create-topbar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex: none;
}
.hud-top-right {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  flex: 0 1 auto;
}
.hud-top-right .hud-playerchip {
  margin-left: 0;
  max-width: min(38vw, 240px);
}
.hud-card-lang {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 6;
}
.hud[data-layout="phone"] .hud-card-lang {
  top: 12px;
  right: 12px;
}

/* Phone sizing */
.hud[data-layout="phone"] .lang-trigger {
  min-height: 44px;
  padding: 0 10px;
}
.hud[data-layout="phone"] .lang-option {
  min-height: 44px;
}
.hud[data-layout="phone"] .lang-wrap.is-compact .lang-trigger {
  min-height: 40px;
  padding: 0 8px;
  gap: 4px;
}
.hud[data-layout="phone"] .lang-wrap.is-compact .lang-label-full,
.hud[data-layout="phone"] .lang-wrap.is-mobile-short .lang-label-full {
  display: none;
}
.hud[data-layout="phone"] .lang-wrap.is-compact .lang-label-short,
.hud[data-layout="phone"] .lang-wrap.is-mobile-short .lang-label-short {
  display: inline;
}
.hud[data-layout="phone"] .landing-top-utils {
  gap: 8px;
}
.hud[data-layout="phone"] .create-topbar-right {
  gap: 8px;
  margin-left: auto;
}
.hud[data-layout="phone"] .hud-top-right {
  grid-area: chip;
  margin-left: 0;
  justify-self: end;
  align-self: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}
.hud[data-layout="phone"] .hud-top-right .hud-playerchip {
  min-width: 0;
  max-width: 100%;
  flex: 0 1 auto;
}
.hud[data-narrow="1"] .lang-wrap.is-compact .lang-trigger {
  min-width: 40px;
  padding: 0 8px;
  gap: 0;
}
.hud[data-narrow="1"] .lang-wrap.is-compact .lang-label-full,
.hud[data-narrow="1"] .lang-wrap.is-compact .lang-label-short,
.hud[data-narrow="1"] .lang-wrap.is-compact .lang-caret {
  display: none;
}
.hud[data-narrow="1"] .hud-lobby-profile {
  max-width: 108px;
}
`;
