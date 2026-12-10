# Spec 046 — Web UI Polish, Dedicated Create Screen & Mobile Fixes
Status: implemented (approved 2026-12-10, user: "apruebo, pero renómbrala a 046 y trabaja en la rama feat/046-ui-polish-create-mobile en un worktree propio"). Result: FR-793..FR-809 and NFR-222..NFR-226 met; zero horizontal overflow at 1440x900 and 390x844 across Landing, Create Match, Join, Lobby, and Live Match.
Tier: Light SDD (`apps/web` only; no server, protocol, sim, shared, or map-format changes; no new dependencies).
Ids: FR-793..FR-809, NFR-222..NFR-226 (highest in use on origin/main: FR-792, NFR-221).

## Context and goal
Two independent design reviews of the FactionFall web viewer (`impeccable` and `juliobsz/skills`) identified concrete usability, hierarchy, and mobile layout breakages across Landing, Join/Lobby, and Live Match, while confirming that the core visual identity — sharp rectangular/cartographic `0px` corners and the wood-and-brass palette (`--hud-umber`, `--hud-wood`, `--hud-gilt`, `--hud-verdigris`, Cormorant SC + Spectral) — is a strong differentiator that must be preserved (no generic rounded-card restyle).

Separately, match creation is currently a raw `<select>` of technical map slugs inside a cramped `<details>` disclosure on the landing page, which breaks on mobile and will not scale to thumbnails, community maps, or custom maps.

Goal: deliver a cohesive polish pass across the web UI that (1) refines the Landing page, (2) moves match creation to a dedicated, catalog-ready screen, (3) fixes Join/Lobby hierarchy, private-link safety, and mobile overflow, (4) resolves mobile Live Match crowding/clipping, and (5) applies targeted functional layout fixes to the desktop Live Match HUD — all while strictly preserving the sharp cartographic aesthetic and palette.

## Users
- **Host / creator**: opens the landing page (desktop or phone), chooses a map and pace, creates a match, and shares the invite link.
- **Player**: joins a match via link on phone or desktop, predicts victims/absorbers under short countdowns, and follows the map and leaderboard.
- **Spectator**: watches a live match via spectator link (`?match=<id>&spectate=1`).

## User stories
- US-1. As a player opening FactionFall on my phone, I want a legible landing page and a clean single-column lobby with no horizontal overflow so I can join or share a match immediately.
- US-2. As a host, I want a dedicated Create Match screen with visual map cards, legible names, and estimated match duration so I can pick a map and pace confidently and the layout scales when more maps arrive.
- US-3. As a host in the lobby, I want one unmistakable primary action (`Empezar partida`) and my private recovery link tucked safely away so I never accidentally paste my personal token into Discord.
- US-4. As a mobile player during a live match, I want to see the round victim clearly and have an unobstructed map without a permanent minimap or double-row scrubber eating half the screen.
- US-5. As a desktop player during a live match, I want one countdown timer, an unclipped filterable candidate list, clear round navigation, and a right-sized leaderboard so I can predict quickly under pressure.

## Functional requirements

### Landing (`/` or `/?start=1`)
- FR-793: WHILE on the Landing screen at mobile width (<= 720 px), THE SYSTEM SHALL apply a dark veil behind the pitch and primary controls so background atlas text does not bleed through copy, and SHALL tighten vertical spacing to eliminate the ~220–250 px empty gap above the footer.
- FR-794: THE SYSTEM SHALL replace the inline Create Match disclosure on the Landing console with a clear navigation control (`Crear partida`) that opens the dedicated Create Match screen (`/?create=1`), keeping Landing focused on entering a match link/code or navigating to creation.

### Dedicated Create Match screen (`/?create=1`)
- FR-795: WHEN the address requests `/?create=1` (or the user clicks `Crear partida` from Landing), THE SYSTEM SHALL render a dedicated Create Match view with a `← Inicio` back control, a map catalog area (2-column grid on desktop, 1-column horizontal cards on mobile), and a configuration rail (right column on desktop, bottom section on mobile).
- FR-796: FOR each public map returned by `/config`, THE SYSTEM SHALL render a sharp-cornered (`0px`) map card showing a legible Spanish display name (falling back to the map `id`), a preview thumbnail when available (or a clean dark cartographic placeholder), faction count, and estimated duration at the active pace; counts MAY be read from the server's public `GET /maps/<id>/map.json` with graceful fallback if unavailable.
- FR-797: WHILE only official maps are available, THE SYSTEM SHALL NOT render empty source tabs (`Comunidad` / `Mis mapas`) or dead import buttons, while keeping the catalog container structured so source tabs, search, and an import action can be mounted without changing the screen layout.
- FR-798: IN the configuration rail, THE SYSTEM SHALL display the selected map summary, the 3-option pace selector (`Rápido`, `Normal`, `Lento`) with live round interval and estimated total duration, and a single solid-gilt primary CTA (`Crear partida →`), preserving existing retry/idempotency (`requestId`) and error-retention behavior.

### Join & Lobby (`/?match=<id>`)
- FR-799: THE SYSTEM SHALL reserve the solid-gilt primary button style (`.hud-btn.primary`) for the single forward action on each screen (`Unirme` on Join, `Empezar partida` on Lobby); `Copiar enlace` SHALL use a secondary brass-outline style.
- FR-800: IN the private recovery link section (`Tu enlace personal`), THE SYSTEM SHALL omit any `Compartir…` button and SHALL collapse the link and its secondary copy control behind a discreet `Mostrar` disclosure with a lock cue.
- FR-801: IN the Lobby header, THE SYSTEM SHALL display the match's map name and pace context alongside the lobby status.
- FR-802: AT mobile width (390×844), THE Lobby SHALL render in a single column with a full-width URL display, `Copiar` / `Compartir` actions in a 2-column row below (>= 44 px height), and zero horizontal overflow (`scrollWidth <= clientWidth`).

### Live Match — Mobile (<= 720 px)
- FR-803: WHILE predicting on mobile, THE SYSTEM SHALL place the round victim banner (`Víctima de la ronda`) above the candidate controls so it is never pushed below or horizontally clipped, and SHALL format long duel faction names so both sides remain readable without collapsing both to truncated stubs.
- FR-804: AT mobile width, THE SYSTEM SHALL replace the permanent `104×92 px` opaque minimap with an on-demand `Vista` toggle control so the top-right corner of the map stays unobstructed by default.
- FR-805: AT mobile width, THE SYSTEM SHALL compact the bottom round navigation bar into a single compact row (and hide/collapse history navigation on round 1 when no past rounds exist).

### Live Match — Desktop (> 720 px, targeted layout fixes only)
- FR-806: WHILE a prediction window is open on desktop, THE SYSTEM SHALL display the countdown timer in one authoritative place (the top bar) and SHALL omit the duplicate `Cierra en X` timer from the bottom prediction dock.
- FR-807: IN the desktop prediction dock (`.hud-picks`), THE SYSTEM SHALL size or scroll the candidate list cleanly so no row is clipped mid-line, and WHEN a match has more than 12 candidate factions, THE SYSTEM SHALL provide an inline quick filter input inside the prediction dock.
- FR-808: IN the desktop footer round scrubber, THE SYSTEM SHALL replace the 6 nearly identical arrow symbols (`< > « ‹ › »`) with clear, distinct navigation controls (`Inicio`, `‹`, round pills, `›`, `Centrar vista`).
- FR-809: THE `Clasificación` panel SHALL size to its actual content height (no ~400 px empty reservation) and SHALL clear any `Cargando…` placeholder once leaderboard data has arrived.

## Non-functional requirements
- NFR-222: Visual identity preserved — every panel, card, button, and HUD frame across Landing, Create, Join, Lobby, and Live Match keeps sharp `0px` rectangular/cartographic corners and uses exclusively `TOKENS` from `apps/web/src/core/hud-tokens.ts`; all `PAIRS` WCAG contrast checks remain green.
- NFR-223: Architecture & purity — `apps/web/src/core/` stays pure (no DOM, no I/O, no `Math.random()` / `Date.now()`); anti-spoiler invariant is unchanged; no changes outside `apps/web`; no new dependencies.
- NFR-224: Strings — all UI copy stays in Spanish in `apps/web/src/core/strings.ts` with zero unused keys.
- NFR-225: Responsiveness & accessibility — `scrollWidth <= clientWidth` at both `390×844` and `1440×900` on every screen; primary touch targets >= 44 px tall on phone; visible keyboard focus rings and `prefers-reduced-motion` preserved.
- NFR-226: Visual verification — before/after screenshots at `1440×900` and `390×844` for Landing, Create Match, Join, Lobby, and Live Match, plus an interactive before/after slider widget in the implementer thread.

## Edge cases
- Public creation disabled (`options.enabled === false`) or `/config` request fails on `/?create=1`: show the existing Spanish message and retry button cleanly inside the Create screen, with `← Inicio` still working.
- Unknown or custom map `id` returned by `/config` (not in the client presentation table) or `map.json` fetch fails: card falls back cleanly to the map `id`, dark cartographic placeholder thumbnail, and omits faction/duration counts rather than showing `NaN` or blocking creation.
- Spectator link (`?match=<id>&spectate=1`) on mobile and desktop: no prediction dock, single-row scrubber on mobile, unobstructed map.
- Very long faction names (e.g. `Santa Cruz de Tenerife` vs `Las Palmas`) in mobile duel banners: wrap or abbreviate cleanly without losing either faction name.

## Out of scope
- Any change to `apps/server`, `apps/bot`, `packages/protocol`, `packages/shared`, `packages/sim`, or the map package format.
- Community map backend, user accounts, in-page map importer, map editor, or new game modes (only the Create screen's structural readiness is in scope).
- Restyling the Live Match WebGL map, faction colors, or introducing rounded-corner/glassmorphism aesthetics.

## Done criteria
- Unit & pure-module tests (tests first) covering: `chooseScene` for `/?create=1`, map presentation/fallback metadata & duration calculation, candidate filter logic, mobile victim/duel formatting, and `hud-tokens` / `strings` scans.
- `npm run typecheck` and full `npm test` green.
- Reviewed before/after screenshots (desktop `1440×900` + mobile `390×844`) for Landing, Create, Lobby, and Live Match saved under `.claude/review/046/` and presented via before/after slider widget.
- Final pass with the `unslop-ui` skill.
- One reviewer pass before PR merge; PR sets `Status: implemented`, archives spec 046 to `specs/archive/046-ui-polish-create-mobile/`, and updates `MEMORY.md` and `docs/board.md`.

## Open questions
None — all design directions were validated via the two design reviews and the Create Match interactive mockup.
