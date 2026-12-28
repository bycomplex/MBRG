import { PHONE } from '../core/hud-layout';
import { TABLE, pageCss } from '../core/table';
// The stylesheet of the match screen HUD (spec 010), as a string so the shell injects it and the tests scan it. Colours are the
// token variables of core/hud-tokens.ts; the layout is chosen by data-layout, never by a media query.
export const PANEL_CSS = `${pageCss()}
/* Self-hosted fonts (SIL Open Font License; the licences are in public/fonts). Latin subset: it covers Spanish. */
@font-face { font-family: 'Cormorant SC'; font-weight: 500; font-style: normal; font-display: swap; src: url('/fonts/cormorant-sc-500.woff2') format('woff2'); }
@font-face { font-family: 'Cormorant SC'; font-weight: 600; font-style: normal; font-display: swap; src: url('/fonts/cormorant-sc-600.woff2') format('woff2'); }
@font-face { font-family: 'Cormorant SC'; font-weight: 700; font-style: normal; font-display: swap; src: url('/fonts/cormorant-sc-700.woff2') format('woff2'); }
@font-face { font-family: 'Spectral'; font-weight: 400; font-style: normal; font-display: swap; src: url('/fonts/spectral-400.woff2') format('woff2'); }
@font-face { font-family: 'Spectral'; font-weight: 400; font-style: italic; font-display: swap; src: url('/fonts/spectral-italic-400.woff2') format('woff2'); }
@font-face { font-family: 'Spectral'; font-weight: 500; font-style: normal; font-display: swap; src: url('/fonts/spectral-500.woff2') format('woff2'); }
@font-face { font-family: 'Spectral'; font-weight: 600; font-style: normal; font-display: swap; src: url('/fonts/spectral-600.woff2') format('woff2'); }
/* The match screen HUD (spec 010). Colours come from the token variables ('--hud-*', set from core/hud-tokens.ts); the layout
   is chosen by 'data-layout' on the root (set from core/hud-layout.ts), never by a media query, so JS and CSS cannot disagree. */
.hud { position: fixed; inset: 0; pointer-events: none; color: var(--hud-text); font: 14px/1.45 var(--hud-body, Spectral, Georgia, serif); }
.hud > * { pointer-events: auto; }
.hud [hidden] { display: none !important; }
/* every scrollable area of the HUD uses the HUD tokens (no bright default bar) */
.hud * { scrollbar-width: thin; scrollbar-color: var(--hud-gilt-dim) var(--hud-umber); }
.hud-frame { background: var(--hud-wood); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); outline: 1px solid var(--hud-gilt-dim); outline-offset: -5px; }
/* spec 015 FR-425: on the desk the panels are a darker, slightly translucent wood with a blur of the map behind; the double gilt frame is two lines, so the panel colour shows between them */
.hud[data-layout="desk"] .hud-frame { background: var(--hud-panel); backdrop-filter: blur(${TABLE.panel.blur}px); }
.hud-title { font: 600 17px var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.03em; color: var(--hud-gilt); }
.hud-muted { color: var(--hud-muted); font-style: italic; font-size: 12px; }
.hud-num { font-variant-numeric: lining-nums tabular-nums; }

/* top bar (spec 031: slim 52 px refined cartographic brass bar) */
.hud-top { position: absolute; left: 0; right: 0; top: 0; z-index: 6; height: 52px; display: flex; align-items: center; box-sizing: border-box; gap: 16px; padding: 0 16px; }
.hud-brand { display: inline-flex; align-items: center; gap: 8px; padding-right: 14px; border-right: 1px solid var(--hud-gilt-dim); font: 700 17px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.14em; color: var(--hud-gilt); flex: none; }
.hud-brand-logo { width: 26px; height: 29px; flex: none; display: block; }
.hud-top .hud-round { font: 600 22px var(--hud-display, 'Cormorant SC', Georgia, serif); }
.hud-top .hud-phase { padding: 2px 10px; border-radius: 0; background: var(--hud-umber); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); color: var(--hud-gilt); font-size: 12px; letter-spacing: 0.02em; white-space: nowrap; }
.hud-top .hud-count { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); font: 600 30px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); }
.hud-top .hud-count { margin: 0; }
.hud-top .hud-count:empty { display: none; }

/* live mark, floating target pill (spec 031) and replay band */
.hud-livemark { display: inline-flex; align-items: center; gap: 6px; color: var(--hud-verdigris); font-style: italic; font-size: 12.5px; white-space: nowrap; }
.hud-livemark::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--hud-verdigris); flex: none; }
.hud-pill { position: absolute; left: 50%; top: 62px; transform: translateX(-50%); z-index: 3; display: inline-flex; align-items: center; gap: 9px; padding: 6px 16px; border-radius: 0; max-width: min(560px, calc(100vw - 560px)); box-shadow: inset 0 0 0 1px var(--hud-pill-edge), 0 8px 22px rgba(0, 0, 0, 0.5); outline: 1px solid var(--hud-pill-edge); outline-offset: -4px; }
.hud[data-layout="desk"] .hud-pill { background: var(--hud-pill-bg); }
.hud-pill .hud-victim { font-size: 13px; font-weight: 500; color: var(--hud-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hud-band { position: absolute; left: 50%; top: 60px; transform: translateX(-50%); display: flex; align-items: center; gap: 16px; padding: 7px 14px; max-width: calc(100vw - 24px); border-radius: 0; }
.hud-band .hud-btn { min-height: 30px; }

/* left column: chronicle and factions */
.hud-left { position: absolute; left: 12px; top: 64px; width: 280px; box-sizing: border-box; max-height: calc(100vh - 76px); display: flex; flex-direction: column; overflow: hidden; padding: 12px 16px; border-radius: 0; }
.hud-chron-section { flex: 0 1 auto; display: flex; flex-direction: column; min-height: 0; }
.hud-factions-section { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }

.hud-chron { list-style: none; margin: 8px 0 12px; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 28vh; overflow: auto; }
.hud-chron li { flex: none; display: grid; grid-template-columns: 24px 1fr; gap: 8px; padding: 8px 10px; border-radius: 3px; background: var(--hud-umber); box-shadow: inset 0 0 0 1px var(--hud-wood2); font-size: 12.5px; line-height: 1.35; }
.hud-chron b { font: 700 14px var(--hud-display, 'Cormorant SC', Georgia, serif); color: var(--hud-gilt); }
.hud-chron li.pending { color: var(--hud-gilt); box-shadow: inset 2px 0 0 var(--hud-gilt), inset 0 0 0 1px var(--hud-gilt-dim); }
.hud-factions-title { margin-top: 4px; border-top: 1px solid var(--hud-gilt-dim); padding-top: 10px; font-size: 15px; }
.hud-sort { display: flex; gap: 6px; margin: 8px 0 4px; flex-wrap: wrap; }
.hud-chip { min-height: 28px; padding: 0 8px; border: 0; background: none; color: var(--hud-muted); font: 500 12px var(--hud-body, Spectral, Georgia, serif); cursor: pointer; border-bottom: 1px solid transparent; }
.hud-chip[aria-pressed="true"] { color: var(--hud-gilt); border-bottom-color: var(--hud-gilt); }
.hud-search { width: 100%; min-height: 30px; margin: 4px 0; padding: 0 10px; background: var(--hud-umber); color: var(--hud-text); border: 0; box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); font: italic 12px var(--hud-body, Spectral, Georgia, serif); }
.hud-row { position: relative; display: grid; grid-template-columns: 12px 1fr 34px 34px 34px; align-items: center; gap: 8px; min-height: 28px; padding: 0 6px; font-size: 13px; border-radius: 3px; overflow: hidden; }
.hud-row > :not(.hud-row-bar) { position: relative; z-index: 1; }
.hud-row-bar { position: absolute; left: 0; top: 2px; bottom: 2px; z-index: 0; opacity: 0.26; border-radius: 2px; pointer-events: none; }
.hud-headrow { min-height: 18px; font-size: 10.5px; font-style: italic; color: var(--hud-muted); border-bottom: 1px solid var(--hud-gilt-dim); border-radius: 0; }
.hud-headrow span { text-align: right; }
.hud-name { min-width: 0; }
.hud-name small { display: block; font-size: 11px; color: var(--hud-muted); font-style: italic; line-height: 1.1; margin-bottom: 2px; }
.hud-row.out .hud-name, .hud-row.out .hud-fig { color: var(--hud-muted); }
.hud-row.out .hud-n { text-decoration: line-through; }
.hud-fig { text-align: right; color: var(--hud-muted); }
.hud-legend { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; flex: 0 1 auto; min-height: 0; overflow-y: auto; }
.hud-legend li { flex: none; min-height: 28px; }
.hud-more { flex: none; margin-top: 8px; align-self: flex-start; }
.hud-swatch { width: 12px; height: 12px; border-radius: 2px; flex: none; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4); }
/* spec 050 FR-918..FR-922, FR-926 + user amendment 2026-12-16: Option 3 flag frame: a fixed 28 x 20 slot centering a 2 px
   faction-colour border hugging the flag's own opaque bounds (up to 24 x 16 inner; square/2:1/pennant flags are not framed as a
   3:2 cell), 3 px radius; aligned 28 x 20 colour swatch on a mixed map; eliminated dim/desaturation and selected-chip contrast ring
   on the frame. The flagless map keeps the 12 x 12 .hud-swatch and the 12 px legend column. */
.hud-flag { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 20px; }
.hud-flag-frame { display: block; flex: none; border: 2px solid transparent; border-radius: 3px; background-repeat: no-repeat; box-sizing: content-box; }
.hud-swatch-aligned { display: inline-block; flex: none; width: 28px; height: 20px; border-radius: 3px; box-sizing: border-box; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4); }
.hud[data-flags="on"] .hud-row { grid-template-columns: 28px 1fr 34px 34px 34px; }
.hud-row.out .hud-flag { filter: grayscale(1); opacity: 0.55; }
.hud-row.out .hud-swatch-aligned { opacity: 0.55; }
.hud-pick[aria-pressed="true"] .hud-flag-frame { box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65); }
.hud-pick[aria-pressed="true"] .hud-swatch-aligned { box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65); }

/* command panel / bottom hub (spec 031, spec 046 NFR-222 sharp 0px corners) */
.hud-command { position: absolute; left: 304px; right: 262px; bottom: 12px; box-sizing: border-box; max-width: 740px; margin: 0 auto; min-height: 0; padding: 12px 16px; border-radius: 0; display: flex; flex-direction: column; gap: 10px; box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 10px 28px rgba(0, 0, 0, 0.5); }
.hud-line { font-size: 14px; }
.hud-line:empty { display: none; }
.hud-alert { color: var(--hud-ember); }
.hud-nav { display: flex; gap: 8px; flex-wrap: wrap; }
.hud-btn { min-height: 36px; min-width: 36px; padding: 0 14px; border: 0; border-radius: 0; cursor: pointer; background: var(--hud-wood2); color: var(--hud-text); font: 500 13px var(--hud-body, Spectral, Georgia, serif); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); }
.hud-btn:disabled { opacity: 0.45; cursor: default; }
.hud-btn.primary { background: var(--hud-gilt); color: var(--hud-on-gilt); box-shadow: none; font-weight: 600; }
.hud :focus-visible { outline: 2px solid var(--hud-gilt); outline-offset: 2px; }

/* start screen */
.hud-form { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.hud-input { flex: 1; box-sizing: border-box; min-width: 200px; min-height: 40px; padding: 0 10px; background: var(--hud-umber); color: var(--hud-text); border: 0; box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); font: 14px var(--hud-body, Spectral, Georgia, serif); }
.hud-input-readonly { display: flex; align-items: center; padding: 8px 12px; background: var(--hud-wood2); color: var(--hud-text); box-shadow: none; cursor: default; overflow-wrap: anywhere; }
.hud-tools { margin-top: 14px; display: flex; gap: 14px; font-size: 12px; }
.hud-tools a { display: inline-flex; align-items: center; min-height: 32px; color: var(--hud-muted); }
.hud[data-layout="phone"] .hud-tools a { min-height: 44px; min-width: 44px; }

/* minimap (spec 031: Direction 2 headerless bottom-corner dock; spec 046 FR-804 on-demand toggle on phone) */
.hud-mini-toggle { display: none; }
.hud-credit { position: absolute; right: 262px; bottom: 12px; z-index: 3; pointer-events: auto; font: 12px/1.4 var(--hud-body, Spectral, Georgia, serif); }
.hud-credit-line { display: block; margin-left: auto; padding: 4px 8px; border: 0; border-radius: 0; background: var(--hud-panel); color: var(--hud-text); font: inherit; cursor: pointer; }
.hud-credit-pop { position: absolute; right: 0; bottom: calc(100% + 6px); box-sizing: border-box; width: 250px; padding: 12px; background: var(--hud-dock); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 10px 28px rgba(0, 0, 0, 0.5); font-size: 14px; }
.hud-credit-pop[hidden] { display: none; }
.hud-credit-pop dl { margin: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; overflow-wrap: anywhere; }
.hud-credit-pop dt { color: var(--hud-muted); }
.hud-credit-pop dd { margin: 0; }
.hud-credit-pop a { color: var(--hud-gilt); }
.hud[data-layout="phone"] .hud-credit { right: 8px; bottom: calc(var(--hud-dock-h) + 6px); }
.hud[data-layout="phone"] .hud-credit-line { min-height: 32px; background: var(--hud-dock); }
.hud-mini { position: absolute; right: 12px; bottom: 12px; width: 238px; box-sizing: border-box; padding: 6px; border-radius: 0; }
.hud-minibox { position: relative; overflow: hidden; touch-action: none; cursor: crosshair; line-height: 0; border-radius: 0; }
.hud-minicanvas { width: 100%; height: auto; display: block; box-shadow: 0 0 0 1px var(--hud-gilt-dim); }
.hud-minirect { position: absolute; border: 1.5px solid var(--hud-text); box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.28); pointer-events: none; }

/* track of rounds (spec 031 rail + spec 034 dynamic sliding window, pinned Inicio, pager arrows and click-to-jump) */
.hud-roundsel { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.hud-track-label:empty { display: none; }
.hud-track-label { flex: none; padding: 2px 6px; border: 0; border-radius: 3px; background: none; color: var(--hud-gilt); font: 600 13px var(--hud-display, 'Cormorant SC', Georgia, serif); white-space: nowrap; cursor: pointer; text-decoration: underline dotted var(--hud-gilt-dim); text-underline-offset: 3px; }
.hud-track-label:disabled { cursor: default; text-decoration: none; }
.hud-jump-box { position: relative; display: inline-flex; align-items: stretch; flex: none; margin-right: 12px; border-radius: 4px; background: var(--hud-umber); box-shadow: 0 0 0 1px var(--hud-gilt); }
.hud-jump-box::after { content: ''; position: absolute; right: -8px; top: 3px; bottom: 3px; width: 1px; background: var(--hud-gilt-dim); opacity: 0.7; pointer-events: none; }
.hud-jump-input { flex: none; width: 46px; min-width: 42px; min-height: 26px; padding: 0 4px; box-sizing: border-box; text-align: center; background: transparent; color: var(--hud-text); border: 0; border-radius: 4px 0 0 4px; font: 600 13px var(--hud-display, 'Cormorant SC', Georgia, serif); }
.hud-jump-confirm { flex: none; min-width: 30px; min-height: 26px; padding: 0 10px; border: 0; border-radius: 0 4px 4px 0; background: var(--hud-gilt); color: var(--hud-on-gilt); font: 700 12px var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.04em; cursor: pointer; white-space: nowrap; }
.hud-track-pager { flex: none; min-width: 24px; min-height: 26px; padding: 0 4px; border: 0; border-radius: 3px; background: var(--hud-umber); color: var(--hud-gilt); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); cursor: pointer; font: 600 14px/1 var(--hud-body, Spectral, Georgia, serif); }
.hud-track-pager:disabled { opacity: 0.35; cursor: default; }
/* FR-660 FR-664: dynamic sliding window confined to available width, no horizontal overflow */
.hud-track { position: relative; display: flex; align-items: center; justify-content: center; gap: 4px; flex: 1 1 0; min-width: 0; flex-wrap: nowrap; overflow: hidden; padding: 4px 2px; touch-action: pan-y; }
.hud-track::before { content: ''; position: absolute; left: 10px; right: 10px; top: 50%; height: 2px; margin-top: -1px; background: var(--hud-gilt-dim); opacity: 0.45; pointer-events: none; z-index: 0; }
.hud-dot { position: relative; z-index: 1; flex: none; min-width: 28px; min-height: 28px; padding: 0 4px; border-radius: 0; border: 0; background: var(--hud-umber); color: var(--hud-muted); font: 600 12px var(--hud-display, 'Cormorant SC', Georgia, serif); cursor: pointer; box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); }
.hud-dot.current { background: var(--hud-gilt); color: var(--hud-on-gilt); box-shadow: 0 0 0 3px rgba(0, 0, 0, 0.45); }
.hud-dot.live:not(.current) { box-shadow: inset 0 0 0 2px var(--hud-verdigris); color: var(--hud-verdigris); }
.hud-dot:disabled { opacity: 0.45; cursor: default; }
.hud-dot.future { opacity: 1; background: var(--hud-wood); color: var(--hud-gilt); box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.hud-slider { width: 100%; accent-color: var(--hud-gilt); }

/* state card */
.hud-card { position: absolute; left: 50%; top: 70px; transform: translateX(-50%); width: min(460px, calc(100vw - 24px)); max-height: calc(100vh - 24px); box-sizing: border-box; overflow-y: auto; padding: 16px 20px; }
.hud-card .hud-title { font-size: 19px; }
.hud-card p { margin: 4px 0 0; }
/* FR-448: the winning player, in verdigris against the gilt of the faction */
.hud-card .hud-champion { color: var(--hud-verdigris); font-weight: 600; }
.hud-card .hud-champion[hidden] { display: none; }
.hud[data-state="loading"] .hud-card,
.hud[data-state="start"] .hud-card,
.hud[data-state="error"] .hud-card { top: 50%; transform: translate(-50%, -50%); }
.hud-bar { height: 3px; margin-top: 12px; background: var(--hud-wood2); overflow: hidden; }
.hud-bar i { display: block; width: 40%; height: 100%; background: var(--hud-gilt); animation: hud-slide 1.6s ease-in-out infinite alternate; }
@keyframes hud-slide { from { transform: translateX(0); } to { transform: translateX(150%); } }

/* phone */
.hud-dock { position: absolute; left: 0; right: 0; bottom: 0; display: none; }
.hud[data-layout="phone"] .hud-dock { display: flex; flex-direction: column; }
/* FR-439: a handle on top of the tabs; the whole dock folds to handle + tabs (72 px) and unfolds again */
.hud-handle { position: relative; display: block; width: 100%; height: 22px; padding: 0; border: 0; background: none; cursor: pointer; flex: none; }
.hud-handle::before { content: ''; position: absolute; left: 50%; top: 9px; width: 44px; height: 4px; margin-left: -22px; border-radius: 2px; background: var(--hud-gilt-dim); }
.hud-handle::after { content: ''; position: absolute; left: 0; right: 0; top: -22px; bottom: 0; }
.hud[data-layout="phone"] .hud-left,
.hud[data-layout="phone"] .hud-right { position: static; width: auto; max-height: none; box-shadow: none; outline-width: 0; background: none; backdrop-filter: none; padding: 0; }
.hud[data-layout="phone"] .hud-left { display: none; }
.hud[data-layout="phone"] .hud-command { position: static; min-height: 0; padding: 10px 16px; box-shadow: none; outline-width: 0; background: none; backdrop-filter: none; }
.hud[data-layout="phone"] .hud-dock,
.hud[data-layout="phone"] .hud-top,
.hud[data-layout="phone"] .hud-mini { background: var(--hud-dock); backdrop-filter: none; }
.hud[data-layout="phone"] .hud-top { height: 50px; display: grid; grid-template-columns: minmax(0, max-content) auto minmax(0, 1fr); grid-template-areas: "round count chip" "phase count chip"; align-items: center; column-gap: 6px; row-gap: 0; padding: 0 8px; }
.hud[data-layout="phone"] .hud-brand,
.hud[data-layout="phone"] .hud-pill { display: none; }
.hud[data-layout="phone"] .hud-top .hud-count { position: static; transform: none; grid-area: count; font-size: 22px; white-space: nowrap; justify-self: center; align-self: center; }
.hud[data-layout="phone"] .hud-top .hud-round { grid-area: round; font-size: 16px; line-height: 1.1; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; align-self: end; }
.hud[data-layout="phone"] .hud-top .hud-phase { grid-area: phase; font-size: 10.5px; line-height: 1.1; font-style: italic; color: var(--hud-muted); background: none; box-shadow: none; padding: 0; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; align-self: start; }
.hud[data-layout="phone"] .hud-top .hud-playerchip { justify-self: end; align-self: center; min-width: 0; max-width: 100%; padding: 2px 5px; gap: 3px; font-size: 11px; overflow: hidden; }
.hud[data-layout="phone"] .hud-btn { min-height: 44px; min-width: 44px; }
.hud[data-layout="phone"] .hud-chip,
.hud[data-layout="phone"] .hud-dot,
.hud[data-layout="phone"] .hud-search { min-height: 44px; min-width: 44px; }
.hud[data-layout="phone"] .hud-mini-toggle { display: inline-flex; align-items: center; justify-content: center; position: absolute; top: 58px; right: 8px; z-index: 4; min-height: 44px; padding: 0 12px; background: var(--hud-dock); color: var(--hud-gilt); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim); }
.hud[data-layout="phone"] .hud-mini-toggle[aria-expanded="true"] { background: var(--hud-wood2); box-shadow: inset 0 0 0 1px var(--hud-gilt); }
.hud[data-layout="phone"] .hud-mini { top: 108px; right: 8px; bottom: auto; width: 104px; padding: 4px 6px 6px; }
.hud[data-layout="phone"]:not([data-minimap="open"]) .hud-mini { display: none; }
/* a tall map never makes the minimap taller than the room the cards below it were placed for */
.hud[data-layout="phone"] .hud-minicanvas { width: auto; height: auto; max-width: 100%; max-height: 92px; margin: 0 auto; }
.hud[data-layout="phone"] .hud-band { top: 58px; }
.hud[data-layout="phone"] .hud-livemark { display: none; }
.hud[data-layout="phone"] .hud-legend li { min-height: 44px; }
/* a state card (winner, halt) sits under the minimap, never over it (58 px bar + about 100 px minimap) */
.hud[data-layout="phone"] .hud-card { top: 168px; max-height: calc(100vh - 168px - var(--hud-dock-h) - 8px); }
/* FR-446: the winner of a finished match is one slim line under the bar, left of the minimap, so it never covers the map the player is reviewing */
.hud[data-layout="phone"][data-state="finished"] .hud-card { top: 58px; left: 8px; transform: none; width: auto; max-width: calc(100vw - 128px); max-height: none; padding: 6px 10px; }
.hud[data-layout="phone"][data-state="finished"] .hud-card .hud-title { font-size: 15px; }
.hud[data-layout="phone"][data-state="finished"] .hud-card p:not(.hud-champion) { display: none; }
.hud[data-layout="phone"][data-state="loading"] .hud-card,
.hud[data-layout="phone"][data-state="start"] .hud-card,
.hud[data-layout="phone"][data-state="error"] .hud-card { top: 50%; max-height: calc(100vh - 24px); }
.hud-tabs { display: flex; flex: none; }
.hud-tab { flex: 1; min-height: 50px; border: 0; border-top: 3px solid transparent; background: none; color: var(--hud-muted); font: 600 16px var(--hud-display, 'Cormorant SC', Georgia, serif); cursor: pointer; }
.hud-tab[aria-selected="true"] { color: var(--hud-gilt); border-top-color: var(--hud-gilt); }
.hud[data-layout="phone"] .hud-tab { min-width: 0; padding: 0 2px; font-size: 15px; }
.hud[data-layout="phone"][data-dock="folded"] .hud-tab[aria-selected="true"] { color: var(--hud-muted); border-top-color: transparent; }
.hud-pane { max-height: 46vh; overflow: auto; padding: 10px 16px 18px; }

/* create, join and lobby (spec 013) */
.hud-create { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--hud-gilt-dim); }
.hud-field { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
.hud-field > span { color: var(--hud-muted); font-size: 12px; }
.hud-choices { display: flex; gap: 8px; flex-wrap: wrap; }
.hud-choice[aria-pressed="true"] { background: var(--hud-gilt); color: var(--hud-on-gilt); box-shadow: none; font-weight: 600; }
.hud-note { color: var(--hud-muted); font-size: 12px; margin-top: 4px; }
.hud-link { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; max-width: 100%; }
.hud-link-actions { display: flex; gap: 8px; flex: none; }
.hud-personal, .hud-share { margin-top: 12px; }
.hud-personal-disclosure { border: 1px solid var(--hud-gilt-dim); background: var(--hud-umber); padding: 8px 10px; }
.hud-personal-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; list-style: none; }
.hud-personal-summary::-webkit-details-marker { display: none; }
.hud-personal-summary .hud-title { font: 500 12.5px/1.3 var(--hud-body, Spectral, Georgia, serif); color: var(--hud-muted); letter-spacing: 0; }
.hud-personal-cue { font: 600 11px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; color: var(--hud-gilt); text-decoration: underline dotted var(--hud-gilt-dim); text-underline-offset: 3px; flex: none; }
.hud-personal-body { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--hud-wood2); }
.hud-lobby-bg { position: fixed; inset: 0; z-index: 0; pointer-events: none; background-size: cover; background-position: center; background-repeat: no-repeat; opacity: 0.36; }
.hud-lobby-veil { position: fixed; inset: 0; z-index: 0; pointer-events: none; background: radial-gradient(circle at 60% 45%, rgba(0, 0, 0, 0.25) 0%, rgba(0, 0, 0, 0.82) 72%, var(--hud-umber) 100%); }
.hud-lobby-topbar { position: fixed; left: 0; right: 0; top: 0; z-index: 6; height: 50px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 20px; background: var(--hud-dock); border-bottom: 1px solid var(--hud-gilt-dim); }
.hud-lobby-brand { font: 700 16px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.16em; color: var(--hud-gilt); }
.hud-lobby-chips { display: flex; align-items: center; gap: 8px; min-width: 0; }
.hud-lobby-chip { padding: 4px 10px; background: var(--hud-wood); border: 1px solid var(--hud-gilt-dim); color: var(--hud-text); font-size: 12px; white-space: nowrap; }
.hud-lobby-chip.live { color: var(--hud-verdigris); border-color: var(--hud-ally-edge); background: var(--hud-ally-bg); }
.hud-lobby-profile { display: inline-flex; align-items: center; gap: 6px; max-width: 180px; min-height: 30px; padding: 2px 10px 2px 4px; border: 1px solid var(--hud-gilt-dim); background: var(--hud-wood); color: var(--hud-gilt); font: 600 12px/1.2 var(--hud-body, Spectral, Georgia, serif); cursor: pointer; }
.hud-lobby-profile:hover { border-color: var(--hud-gilt); }
.hud-lobby { position: relative; z-index: 2; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px 28px; padding: 22px 26px; }
.hud-lobby > * { min-width: 0; }
.hud-lobby-head { grid-column: 1 / -1; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--hud-wood2); }
.hud-lobby-head-left { min-width: 0; }
.hud-lobby-head .hud-title { font-size: 24px; letter-spacing: 0.08em; }
.hud-lobby-sub { margin: 4px 0 0; color: var(--hud-muted); font-size: 13px; }
.hud-lobby-code { flex: none; padding: 5px 10px; background: var(--hud-umber); border: 1px solid var(--hud-gilt-dim); color: var(--hud-text); font: 600 12px/1 monospace; letter-spacing: 0.06em; }
.hud-lobby-meta { display: none; grid-column: 1 / -1; margin: 0; padding: 6px 10px; background: var(--hud-umber); border: 1px solid var(--hud-wood2); color: var(--hud-muted); font-size: 12.5px; }
.hud-lobby-colhead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.hud-lobby-coltitle { font: 600 12px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.14em; color: var(--hud-gilt); }
.hud-lobby-colhint { font: italic 12px/1.2 var(--hud-body, Spectral, Georgia, serif); color: var(--hud-muted); }
.hud-lobby-colhint.private { font-style: normal; font-weight: 600; color: var(--hud-gilt); padding: 2px 8px; background: var(--hud-umber); border: 1px solid var(--hud-gilt-dim); }
.hud-lobby-players { padding-right: 16px; border-right: 1px solid var(--hud-wood2); }
.hud-lobby-share { display: flex; flex-direction: column; gap: 10px; }
.hud-lobby-share .hud-share,
.hud-lobby-share .hud-personal { margin-top: 0; }
.hud-lobby-action { margin-top: auto; padding-top: 10px; border-top: 1px solid var(--hud-wood2); justify-content: flex-end; align-items: center; }
.hud-lobby-action .hud-btn.primary { min-height: 42px; padding: 0 22px; font: 700 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.12em; }
.hud-count { font: italic 12.5px/1.2 var(--hud-body, Spectral, Georgia, serif); color: var(--hud-muted); margin: 0; }
.hud-players { list-style: none; margin: 0; padding: 0; max-height: 30vh; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
.hud-player-card { display: flex; align-items: center; gap: 10px; padding: 9px 10px; background: var(--hud-umber); border: 1px solid var(--hud-wood2); }
.hud-player-card.me { border-color: var(--hud-gilt-dim); background: var(--hud-wood2); }
.hud-player-initial { width: 28px; height: 28px; flex: none; display: inline-flex; align-items: center; justify-content: center; background: var(--hud-wood); border: 1px solid var(--hud-gilt-dim); color: var(--hud-gilt); font: 700 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); }
.hud-avatar { position: relative; box-sizing: border-box; flex: none; display: inline-flex; align-items: center; justify-content: center; overflow: hidden; background: var(--hud-wood); border: 1px solid var(--hud-gilt-dim); color: var(--hud-gilt); font: 700 13px/1 var(--hud-display, 'Cormorant SC', Georgia, serif); }
.hud-avatar-initial { line-height: 1; }
.hud-avatar-img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
.hud-player-info { flex: 1 1 auto; min-width: 0; }
.hud-player-name { display: block; font-size: 13.5px; font-weight: 600; color: var(--hud-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hud-player-badge { flex: none; padding: 2px 7px; font: 600 10px/1.2 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.1em; }
.hud-player-badge.host { background: var(--hud-wood); border: 1px solid var(--hud-gilt-dim); color: var(--hud-gilt); }
.hud-player-badge.ready { color: var(--hud-verdigris); }
.hud-btn { white-space: nowrap; }
.hud-link .hud-input { min-width: 0; flex: 1 1 160px; font-family: monospace; font-size: 12.5px; }
.hud-link .hud-btn { flex: none; }
.hud[data-layout="desk"] .hud-link { flex-wrap: nowrap; }
.hud[data-layout="phone"] .hud-lobby-topbar { padding: 0 8px; gap: 6px; overflow: visible; }
.hud[data-layout="phone"] .hud-lobby-brand { display: none; }
.hud[data-layout="phone"] .hud-lobby-topbar > .hud-lobby-chips:first-child { flex: none; }
.hud[data-layout="phone"] .hud-lobby-topbar > .hud-lobby-chips:last-child { flex: 1 1 auto; justify-content: flex-end; min-width: 0; gap: 4px; }
.hud[data-layout="phone"] .hud-lobby-chips .hud-lobby-chip:not(.live) { display: none; }
.hud[data-layout="phone"] .hud-lobby-chips .hud-lobby-chip.live { flex: none; padding: 3px 6px; font-size: 11px; }
.hud[data-layout="phone"] .hud-lobby-profile { min-height: 40px; min-width: 0; flex: 0 1 auto; max-width: 132px; padding: 2px 6px 2px 4px; gap: 4px; overflow: hidden; }
.hud[data-layout="phone"] .hud-lobby-meta { display: block; }
.hud[data-layout="phone"] .hud-lobby-head { flex-direction: column; gap: 8px; }
.hud[data-layout="phone"] .hud-lobby-players { padding-right: 0; border-right: 0; padding-bottom: 12px; border-bottom: 1px solid var(--hud-wood2); }
.hud[data-layout="phone"] .hud-lobby-action { justify-content: stretch; }
.hud[data-layout="phone"] .hud-lobby-action .hud-btn.primary { width: 100%; min-height: 44px; }
.hud[data-layout="phone"] .hud-link { flex-direction: column; }
.hud[data-layout="phone"] .hud-link .hud-input { width: 100%; flex: none; }
.hud[data-layout="phone"] .hud-link-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); width: 100%; gap: 8px; }
.hud[data-layout="phone"] .hud-link-actions .hud-btn { width: 100%; min-width: 0; min-height: 44px; padding: 0 8px; overflow: hidden; text-overflow: ellipsis; }
.hud-card .hud-messages:not(:empty) { margin-top: 8px; }
.hud-watch { margin-top: 12px; }
.hud[data-layout="desk"] .hud-card.hud-lobby { width: min(840px, calc(100vw - 24px)); grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr); }
.hud[data-layout="phone"] .hud-card.hud-lobby { width: min(460px, calc(100vw - 24px)); grid-template-columns: minmax(0, 1fr); padding: 16px; top: 62px; transform: translateX(-50%); max-height: calc(100vh - 74px); }
.hud[data-layout="phone"] .hud-input { min-height: 44px; }
a.hud-btn { display: inline-flex; align-items: center; text-decoration: none; }
.hud-card select.hud-input { min-width: 0; }

/* prediction and results (spec 013) */
.hud-playerchip { position: relative; display: inline-flex; gap: 0.35em; align-items: center; margin-left: auto; align-self: center; min-width: 0; max-width: min(46vw, calc(50% - 90px)); padding: 2px 12px; border: 0; cursor: pointer; background: none; color: var(--hud-gilt); box-shadow: inset 0 0 0 1px var(--hud-gilt); font: 600 13px/1.25 var(--hud-body, Spectral, Georgia, serif); }
/* the box is as tall as its text; the touch area is the box plus an invisible margin (44 px on the phone, FR-429) */
.hud-playerchip::after { content: ''; position: absolute; left: -6px; right: -6px; top: -8px; bottom: -8px; }
.hud[data-layout="phone"] .hud-playerchip::after { top: -13px; bottom: -13px; }
.hud-chip-avatar { font-size: 11px; }
.hud-chip-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hud-chip-stats { flex: none; white-space: nowrap; }
.hud[data-layout="phone"] .hud-chip-name { min-width: 2.2em; flex: 0 1 auto; }
.hud[data-layout="phone"] .hud-chip-stats { flex: 0 0 auto; white-space: nowrap; }
.hud-pop { position: absolute; right: 12px; top: 58px; z-index: 10; box-sizing: border-box; width: min(360px, calc(100vw - 24px)); max-height: calc(100vh - 70px); overflow-y: auto; padding: 12px 16px; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--hud-gilt), 0 14px 36px rgba(0, 0, 0, 0.7); }
.hud[data-layout="desk"] .hud-pop { background: var(--hud-wood); backdrop-filter: none; }
.hud-pop .hud-personal { margin-top: 0; }
.hud-pop-profile { width: 100%; margin-bottom: 10px; }
.hud[data-layout="desk"] .hud-pop .hud-link { flex-wrap: wrap; }
.hud-pop .hud-link .hud-input { flex: 1 1 100%; }
.hud-predict { padding-top: 8px; display: flex; flex-direction: column; gap: 6px; }
.hud-predict-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.hud-predict-count { color: var(--hud-gilt); font-size: 18px; }
.hud-picks { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 1px; max-height: 18vh; overflow: auto; }
.hud-pick { display: inline-flex; align-items: center; gap: 8px; box-sizing: border-box; border: 1px solid var(--hud-gilt-dim); box-shadow: none; }
.hud-pick[aria-pressed="true"] { background: var(--hud-gilt); color: var(--hud-on-gilt); border-color: var(--hud-gilt); box-shadow: none; font-weight: 600; }
.hud-seal { align-self: flex-start; padding: 2px 12px; background: none; color: var(--hud-gilt); box-shadow: inset 0 0 0 1px var(--hud-gilt); font: 600 13px var(--hud-body, Spectral, Georgia, serif); }
/* the rule above the result only separates it from a prediction block shown above it; at the top of the panel the frame already draws the two lines (spec 015 FR-430) */
.hud-result { padding-top: 0; }
.hud-predict:not([hidden]) ~ .hud-result { border-top: 1px solid var(--hud-gilt-dim); padding-top: 8px; }
.hud-result p { margin: 2px 0; }
.hud-predict .hud-line { margin: 0; }
.hud-result[data-right="true"] .hud-title { color: var(--hud-verdigris); }
.hud-result[data-right="false"] .hud-title { color: var(--hud-ember); }
/* desk: the command panel is compact (prediction and result side by side, track and buttons on one row) and never crosses the left column or the minimap */
.hud[data-layout="desk"] .hud-command { flex-direction: row; flex-wrap: wrap; align-content: flex-start; gap: 6px 16px; min-height: 0; padding: 8px 16px; max-height: calc(100vh - 82px); overflow-x: hidden; overflow-y: auto; }
.hud[data-layout="desk"] .hud-command > * { flex: 1 1 100%; min-width: 0; max-width: 100%; }
.hud[data-layout="desk"] .hud-command > .hud-predict,
.hud[data-layout="desk"] .hud-command > .hud-result { flex: 1 1 280px; min-width: 0; }
/* the dots and the five controls: ONE row, pinned to the bottom of the panel (the panel is anchored at the bottom, so the buttons never move between states) */
.hud-controls { display: flex; align-items: center; flex-wrap: nowrap; gap: 8px 12px; margin-top: auto; min-width: 0; max-width: 100%; }
.hud-controls > .hud-roundsel { flex: 1 1 0; }
.hud-controls > .hud-nav { flex: none; justify-content: flex-end; flex-wrap: nowrap; gap: 6px; }
.hud[data-layout="desk"] .hud-command > .hud-predict,
.hud[data-layout="desk"] .hud-command > .hud-result { flex: 1 1 100%; }
/* the result is one line (it never grows the panel); the seal sits on the line row of the prediction instead of a row of its own */
.hud-result { display: flex; align-items: baseline; gap: 4px 8px; white-space: nowrap; overflow: hidden; font-size: 13px; }
.hud-result > * { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; }
.hud-result > .hud-title { flex: none; }
.hud-predict { position: relative; }
/* prediction header (second phone test): the seal is a part of the head row: between the title and the countdown on the desk (it shrinks with an ellipsis), on a row of its own on the phone */
.hud-predict-head { flex-wrap: nowrap; min-width: 0; }
.hud-predict-head > .hud-title { flex: none; }
.hud-predict-head > .hud-predict-count { flex: none; margin-left: auto; white-space: nowrap; }
.hud-predict-head > .hud-seal { box-sizing: border-box; flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; align-self: center; padding: 1px 10px; font-size: 12px; }
.hud[data-layout="phone"] .hud-predict-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; row-gap: 4px; }
.hud[data-layout="phone"] .hud-predict-head > .hud-title { grid-area: 1 / 1; }
.hud[data-layout="phone"] .hud-predict-head > .hud-predict-count { grid-area: 1 / 2; }
.hud[data-layout="phone"] .hud-predict-head > .hud-seal { grid-area: 2 / 1 / 3 / 3; justify-self: start; }
/* FR-445: no reserved row for a seal that is not there yet (the pane is short); it appears when the player has chosen */
.hud[data-layout="phone"] .hud-predict-head > .hud-seal[data-empty="true"] { display: none; }
/* the total is already in the chip of the top bar and the title is implied by the first line: the result stays one line */
/* no phase open: the result takes the place of the empty prediction block and may use two lines (the forced note is long) */
.hud[data-layout="desk"] .hud-command[data-offer="closed"]:has(.hud-result:not([hidden])) > .hud-predict { display: none; }
.hud[data-layout="desk"] .hud-command[data-offer="closed"] .hud-result { flex-wrap: wrap; white-space: normal; }
.hud[data-layout="desk"] .hud-command[data-offer="closed"] .hud-result > * { overflow: visible; text-overflow: clip; }
.hud[data-layout="desk"] .hud-result > .hud-title,
.hud[data-layout="desk"] .hud-result > p:nth-of-type(3) { display: none; }
.hud[data-layout="desk"] .hud-command:has(.hud-predict:not([hidden])) > .hud-title { display: none; }
.hud[data-layout="desk"] .hud-picks { max-height: 108px; padding: 2px 1px; }
.hud[data-layout="desk"] .hud-predict-count { display: none; }
.hud[data-layout="phone"] .hud-predict-count { display: none; }
.hud[data-layout="desk"] .hud-nav-ends { display: none; }
.hud-pick-filter { margin: 2px 0 4px; }
/* compact controls on the desk so the panel stays compact; the phase sentence is already in the top bar */
.hud[data-layout="desk"] .hud-command .hud-btn { min-height: 30px; padding: 0 10px; }
.hud[data-layout="desk"] .hud-command .hud-nav-btn { min-width: 32px; padding: 0 8px; }
.hud[data-layout="desk"] .hud-command .hud-dot { min-width: 26px; min-height: 26px; }
.hud[data-layout="desk"] .hud-command:has(.hud-predict:not([hidden])) > .hud-stage { display: none; }
.hud-seal[data-empty="true"] { visibility: hidden; }
.hud-right { position: absolute; right: 12px; top: 64px; width: 238px; box-sizing: border-box; max-height: calc(100vh - 316px); overflow: auto; padding: 12px 16px; border-radius: 0; }
/* the board (spec 019, spec 046 FR-809): auto-sized to content up to max-height so short leaderboards leave no empty void */
.hud-right:has(.hud-boardscroll) { display: flex; flex-direction: column; height: auto; max-height: calc(100vh - 316px); overflow: hidden; }
.hud-boardtools { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
.hud-boardtools .hud-boardsearch { flex: 1 1 auto; min-width: 0; margin: 0; }
.hud-boardmine { flex: none; padding: 0 6px; min-height: 36px; font-size: 12px; }
.hud-boardstatus { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
.hud-boardstatus[hidden], .hud-boardtools [hidden], .hud-right [hidden] { display: none; }
.hud-boardstatus .hud-note { flex: 1 1 auto; min-width: 0; }
.hud-boardscroll { position: relative; flex: 0 1 auto; min-height: 0; max-height: calc(100vh - 420px); margin-top: 8px; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
.hud-boardscroll:focus-visible { outline: 2px solid var(--hud-gilt); outline-offset: -2px; }
.hud-boardspacer { position: relative; width: 100%; }
.hud-boardlayer { position: absolute; inset: 0; }
.hud-boardrow { box-sizing: border-box; display: grid; grid-template-columns: 34px 28px minmax(0, 1fr) auto; align-items: center; gap: 8px; height: 44px; padding: 0 4px; font-size: 13px; border-bottom: 1px solid var(--hud-wood2); }
.hud-boardlayer .hud-boardrow { position: absolute; left: 0; right: 0; top: 0; }
.hud-boardrow:focus-visible { outline: 2px solid var(--hud-gilt); outline-offset: -2px; }
.hud-boardrow.me { color: var(--hud-gilt); font-weight: 600; background: var(--hud-wood); }
.hud-boardextra { display: flex; justify-content: center; color: var(--hud-muted); }
.hud-boardname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hud-pager { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
.hud-winners { margin-top: 3px; font-size: 12px; color: var(--hud-muted); }
.hud-winners-list { margin: 2px 0 0; padding-left: 16px; }
.hud-link-btn { min-height: 24px; padding: 0 4px; border: 0; background: none; color: var(--hud-gilt); font: 500 12px var(--hud-body, Spectral, Georgia, serif); text-decoration: underline; cursor: pointer; }
.hud[data-layout="phone"] .hud-right { position: static; max-height: none; width: auto; }
.hud[data-layout="phone"] .hud-pop { top: 54px; right: 8px; width: min(360px, calc(100vw - 16px)); }
/* phone dock (FR-445): handle + tabs (72 px), one pane that scrolls and the strip of the round controls (FR-439 to FR-441). Open it is at most 40 % of the screen (45 % on a short one); the shell sets --hud-pane-h and --hud-open-h from dockPaneHeight/dockHeight (core/hud-layout.ts) on every resize, these are the same figures as a fallback. --hud-dock-h is the height the dock has now (the camera inset reads it) */
.hud[data-layout="phone"] { --hud-pane-h: max(${PHONE.paneMin}px, calc(100vh * ${PHONE.shareTall} - ${PHONE.dockFolded + PHONE.strip}px)); --hud-strip-h: ${PHONE.strip}px; --hud-open-h: calc(${PHONE.dockFolded}px + var(--hud-pane-h) + var(--hud-strip-h)); --hud-dock-h: ${PHONE.dockFolded}px; }
.hud[data-layout="phone"][data-dock="open"] { --hud-dock-h: var(--hud-open-h); }
.hud[data-layout="phone"] .hud-pane { box-sizing: border-box; height: var(--hud-pane-h); max-height: none; padding: 6px 12px; overflow: hidden auto; overscroll-behavior: contain; }
.hud[data-layout="phone"] .hud-command { padding: 0; gap: 6px; min-height: 0; }
/* the strip: compact single-row navigation on phone (spec 046 FR-805), hidden on round 1 when no history exists */
.hud-strip { display: none; }
.hud[data-layout="phone"] .hud-strip { position: relative; display: block; flex: none; box-sizing: border-box; height: auto; min-height: 46px; padding: 4px 8px; border-top: 1px solid var(--hud-gilt-dim); }
.hud[data-layout="phone"][data-history="none"] .hud-strip:not(:has(.hud-skip:not([hidden]))) { display: none; }
.hud[data-layout="phone"] .hud-controls { flex-direction: row; align-items: center; flex-wrap: nowrap; gap: 4px; margin: 0; }
.hud[data-layout="phone"] .hud-controls > .hud-nav > .hud-nav-btn:not(.hud-nav-reset) { display: none; }
.hud[data-layout="phone"] .hud-victim { padding: 6px 10px; background: var(--hud-pill-bg); box-shadow: inset 0 0 0 1px var(--hud-pill-edge); color: var(--hud-text); font-size: 13px; white-space: normal; overflow-wrap: anywhere; }
.hud[data-layout="phone"] .hud-track { gap: 4px; }
.hud[data-layout="phone"] .hud-track .hud-dot { min-width: ${PHONE.chip}px; min-height: ${PHONE.chip}px; height: ${PHONE.chip}px; padding: 0 3px; }
.hud-dot.start { border-radius: 0; padding: 0 10px; }
.hud[data-layout="phone"] .hud-dot.start { min-width: 44px; min-height: ${PHONE.chip}px; height: ${PHONE.chip}px; padding: 0 10px; }
.hud[data-layout="phone"] .hud-track-pager { min-width: ${PHONE.chip}px; min-height: ${PHONE.chip}px; height: ${PHONE.chip}px; }
.hud[data-layout="phone"] .hud-track-label { min-height: ${PHONE.chip}px; height: ${PHONE.chip}px; }
.hud[data-layout="phone"] .hud-jump-box { margin-right: 8px; height: ${PHONE.chip}px; }
.hud[data-layout="phone"] .hud-jump-box::after { right: -6px; }
.hud[data-layout="phone"] .hud-jump-input { width: 42px; min-width: 40px; min-height: ${PHONE.chip}px; height: ${PHONE.chip}px; }
.hud[data-layout="phone"] .hud-jump-confirm { min-width: ${PHONE.chip}px; min-height: ${PHONE.chip}px; height: ${PHONE.chip}px; padding: 0 8px; }
.hud[data-layout="phone"] .hud-roundsel { min-height: ${PHONE.chip}px; gap: 4px; }
.hud[data-layout="phone"] .hud-nav { display: flex; flex: none; flex-wrap: nowrap; gap: 4px; justify-content: stretch; }
.hud[data-layout="phone"] .hud-nav .hud-btn { flex: 1 1 0; min-width: 44px; padding: 0 4px; }
/* folded: the strip shrinks to the skip button alone, which floats above the tabs while a tour plays */
.hud[data-layout="phone"][data-dock="folded"] .hud-strip { position: absolute; right: 8px; bottom: 100%; height: auto; margin-bottom: 8px; padding: 0; border: 0; }
.hud[data-layout="phone"][data-dock="folded"] .hud-roundsel,
.hud[data-layout="phone"][data-dock="folded"] .hud-nav > .hud-nav-btn { display: none; }
.hud[data-layout="phone"] .hud-command > .hud-title { display: none; }
.hud[data-layout="phone"] .hud-chron-title { display: none; }
.hud[data-layout="phone"] .hud-chron-section,
.hud[data-layout="phone"] .hud-factions-section { display: block; flex: none; }
.hud[data-layout="phone"] .hud-chron { max-height: none; overflow: visible; margin: 0; }
.hud[data-layout="phone"] .hud-legend { overflow: visible; }
.hud[data-layout="phone"] .hud-factions-title { margin-top: 0; border-top: 0; padding-top: 0; }
.hud[data-layout="phone"] .hud-result { flex-direction: column; align-items: flex-start; white-space: normal; }
.hud[data-layout="phone"] .hud-predict,
.hud[data-layout="phone"] .hud-result { border-top: 0; padding-top: 0; gap: 4px; }
.hud[data-layout="phone"] .hud-picks { max-height: none; overflow: visible; }
.hud[data-layout="phone"] .hud-command[data-offer="open"] > .hud-result { display: none; }
.hud[data-layout="phone"] .hud-command:has(.hud-predict:not([hidden]), .hud-result:not([hidden])) > .hud-stage { display: none; }
.hud[data-layout="phone"] .hud-command[data-offer="closed"]:has(.hud-result:not([hidden])) > .hud-victim { display: none; }
.hud[data-layout="phone"] .hud-command[data-offer="closed"]:has(.hud-result:not([hidden])) > .hud-predict { display: none; }
/* the ranking scrolls with its pane; the own row stays pinned at the bottom of it */
.hud[data-layout="phone"] .hud-board-mine { background: var(--hud-dock); }
.hud-board-mine { flex: none; margin-top: 0; border-top: 1px solid var(--hud-gilt-dim); }
/* on a phone the board fills the pane of the dock (the tab already names it), the list takes what the search row leaves */
.hud[data-layout="phone"] .hud-right:has(.hud-boardscroll) { height: calc(var(--hud-pane-h) - 12px); max-height: none; min-height: 0; overflow: hidden; }
.hud[data-layout="phone"] .hud-right:has(.hud-boardscroll) > .hud-title { display: none; }
.hud[data-layout="phone"] .hud-boardscroll { flex: 1 1 0; min-height: 44px; margin-top: 2px; }
.hud[data-layout="phone"] .hud-boardmine, .hud[data-layout="phone"] .hud-boardcancel { min-height: 44px; }

/* messages of the address */
.hud-messages { color: var(--hud-ember); font-size: 13px; }
.hud-messages:empty { display: none; }

/* round banner (FR-408) and the overlay between close and reveal (FR-409); duel callout (spec 031) */
.hud-banner { position: absolute; inset: 0; z-index: 5; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.hud-banner[hidden] { display: none; }
/* desk: floats at upper-left of the map canvas so the annexation front stays bright and visible beside/below it */
.hud[data-layout="desk"] .hud-banner { align-items: flex-start; justify-content: flex-start; padding: 66px 16px 16px 312px; box-sizing: border-box; }
/* phone: the banner centres in the map area, above the dock, so a short screen never hides it behind the dock */
.hud[data-layout="phone"] .hud-banner { box-sizing: border-box; padding-bottom: calc(var(--hud-dock-h) + 8px); }
.hud-banner[data-fade="on"] { animation: hud-fade-in 150ms ease-out; }
.hud-banner-card { pointer-events: auto; position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 10px; align-items: center; text-align: center; min-width: 0; width: min(440px, calc(100vw - 24px)); max-width: min(460px, calc(100vw - 24px)); padding: 16px 20px; min-height: 44px; border-radius: 0; font: inherit; color: var(--hud-text); cursor: pointer; box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 14px 36px rgba(0, 0, 0, 0.62); }
.hud-duel-eyebrow { font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--hud-gilt); }
.hud-duel-sides { display: flex; align-items: center; justify-content: center; gap: 12px; width: 100%; flex-wrap: nowrap; }
.hud-duel-side { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 0; min-width: 0; font: 600 17px/1.15 var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.04em; }
.hud[data-layout="phone"] .hud-duel-sides { flex-direction: column; gap: 6px; }
.hud[data-layout="phone"] .hud-duel-side { width: 100%; justify-content: center; box-sizing: border-box; font-size: 15px; }
.hud[data-layout="phone"] .hud-duel-fallen .hud-duel-name,
.hud[data-layout="phone"] .hud-duel-taker .hud-duel-name { white-space: normal; overflow: visible; text-overflow: clip; }
.hud-duel-fallen { background: var(--hud-pill-bg); box-shadow: inset 0 0 0 1px var(--hud-pill-edge); color: var(--hud-ember); }
.hud-duel-fallen .hud-duel-name { text-decoration: line-through; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hud-duel-taker { background: var(--hud-ally-bg); box-shadow: inset 0 0 0 1px var(--hud-ally-edge); color: var(--hud-text); }
.hud-duel-taker .hud-duel-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hud-duel-arrow { color: var(--hud-gilt); font-size: 18px; flex: none; }
.hud-banner-line { font-size: 13.5px; color: var(--hud-muted); }
.hud-overlay { position: absolute; left: 50%; top: 110px; transform: translateX(-50%); z-index: 4; padding: 10px 22px; font: 600 20px var(--hud-display, 'Cormorant SC', Georgia, serif); letter-spacing: 0.08em; color: var(--hud-gilt); pointer-events: none; text-align: center; }
.hud-overlay[hidden] { display: none; }
.hud[data-layout="phone"] .hud-overlay { top: 100px; left: 8px; transform: none; box-sizing: border-box; max-width: calc(100vw - 130px); font-size: 16px; }
/* spec 032 FR-625: hover/tap full-name readout */
.hud-maptip { position: fixed; z-index: 6; pointer-events: none; padding: 5px 10px; border-radius: 0; background: var(--hud-panel); color: var(--hud-text); font: 500 13px/1.3 var(--hud-body, Spectral, Georgia, serif); box-shadow: inset 0 0 0 1px var(--hud-gilt-dim), 0 6px 18px rgba(0, 0, 0, 0.55); max-width: min(320px, calc(100vw - 24px)); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hud-maptip[hidden] { display: none; }
@keyframes hud-fade-in { from { opacity: 0; } to { opacity: 1; } }

@media (prefers-reduced-motion: reduce) {
  .hud *, .hud-error * { animation: none !important; transition: none !important; }
  .hud-bar i { width: 100%; }
}
`;
