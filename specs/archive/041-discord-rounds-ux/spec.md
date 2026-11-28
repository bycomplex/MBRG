# Spec 041 — Discord rounds UX
Status: implemented (approved 2026-11-28, user: "aprobada")
Tier: Light SDD (the Discord bot and the viewer's capture mode; no server, protocol, sim or shared change, no access to unrevealed rounds, no new dependency). Depends on 012 (bot), 038 (map images), 039 (label context). Coordinates with 040 (capture performance, PR #110, same capture code). Ids: FR-745..FR-760, NFR-204..NFR-208 (highest in use: FR-744, NFR-203 of spec 040; 039 holds FR-727..FR-734).

## Context and goal
The first live match (2026-11-28) showed three rough edges in Discord:
1. **Choosing a faction on a big map.** With more than 25 candidates the Predict button opens a free-text window. On `world-countries` (193 factions) players must already know the exact names; Discord has no autocomplete in windows or menus, so typing blind is the only way.
2. **The round image arrives late.** Spec 038 posts the round announcement at once and adds the image by an edit when ready. The channel shows text first and the message jumps when the picture lands.
3. **Cluttered captures.** After a conquest, the capture of spec 038/039 draws the former country names of the conquered territories (softened, 45 %) and dims every other label (35 %). In Discord the reader wants the factions, not the old borders' names.

Goal: pick any faction without typing its exact name, post each round announcement already carrying its image, and make Discord captures read as "faction names only".

User decisions (2026-11-28, first live match): (1) up to 250 candidates as menus in private replies (two messages; it covers `world-countries`' 193 factions without typing), beyond that keep the search but answer a miss with the closest names, and point to the command whose autocomplete exists; (2) post the announcement WITH its image, waiting at most 6 s (the capture takes 3-4 s after spec 040), text alone when it is late or fails, because the next round's prediction window opens right after `round-applied` and lasts only 15-25 s; (3) captures draw only faction names, no conquered-territory labels, in capture mode only.

## Users
- **Player in a Discord channel**: predicts without knowing exact names; sees the annexation image together with the announcement.
- **Spectator reading the channel**: captures show who owns what, not who used to.
- **Operator**: announcements are never lost, and the next prediction message is never held more than 6 s by a capture.

## User stories
- US-1. As a player on a large map, I want to see the factions I can choose so that I do not need to know their exact names.
- US-2. As a player who prefers typing, I want a clear pointer to the command with autocomplete so that I find it.
- US-3. As a spectator, I want the round announcement and its image in one message so that the channel does not shift under me.
- US-4. As a spectator, I want the map image to name only factions so that I read the result at a glance.

## Definitions
- **Candidates**: the factions the member may pick in the open phase (the living factions for the victim, the victim's neighbours for the absorber), as spec 012 already defines; never a future round.
- **Group menu**: one select menu holding one alphabetical run of candidates, labelled with its first and last name.
- **Closest names**: the candidates ranked by similarity to the typed text (accents and case ignored, typos tolerated), ties in alphabetical order.
- **Conquered-territory label (capture)**: the label of a territory whose name differs from its owning faction's name (spec 039's *subordinate territory*).

## Functional requirements
Choosing a faction (Discord, bot)
- FR-745: WHEN a member opens the prediction with 26 to 250 candidates, THE SYSTEM SHALL answer privately with ceil(n / 25) select menus (at most ten), five per private message (a second private message when more than five), the candidates in alphabetical order (accents and case ignored), split into runs of equal size to within one, each menu's placeholder naming its first and last faction.
- FR-746: WHEN a member picks a faction in any group menu, THE SYSTEM SHALL register that prediction exactly as picking from the single menu of up to 25 candidates does today (same refusals, same "Chosen: X" answer).
- FR-747: WHEN a member opens the prediction with more than 250 candidates, THE SYSTEM SHALL open the text search window as today, its label pointing to the `/ff predict` command.
- FR-748: WHEN typed text matches no candidate, THE SYSTEM SHALL answer privately with up to 25 closest names as one select menu and one sentence, instead of the bare "no match" sentence.
- FR-749: WHEN typed text matches several candidates, THE SYSTEM SHALL keep offering them as one select menu of at most 25 (prefix matches first), as today.
- FR-750: WHEN the reply of FR-745, FR-748 or FR-749 is shown, THE SYSTEM SHALL end its sentence with a pointer to `/ff predict faction:` as the way to type a name with autocomplete.
- FR-751: WHEN a member runs `/ff predict faction:<text>`, THE SYSTEM SHALL behave as today (autocomplete, one match submits at once, none or several answer as FR-748 and FR-749).
- FR-752: WHILE 25 candidates or fewer exist, THE SYSTEM SHALL offer the single menu exactly as today.

Round announcement with its image (Discord, bot)
- FR-753: WHEN `round-applied` for round k of a followed match is received and images are enabled, THE SYSTEM SHALL post the announcement once, with the round image attached, as soon as the image is ready, and SHALL NOT edit it later to add an image. This replaces the post-then-edit of spec 038 FR-718.
- FR-754: IF the capture fails, is refused or is not ready 6 s after the event was received, THEN THE SYSTEM SHALL post the announcement without the image and log the failure; the image arriving later SHALL NOT be added.
- FR-755: IF Discord refuses the post that carries the image, THEN THE SYSTEM SHALL post the announcement once more without it (an announcement is never lost for its image).
- FR-756: WHILE the announcement of FR-753 waits for its image, THE SYSTEM SHALL post nothing of that match after it (later events of the channel are announced in order, after it), so the next prediction message is held at most the 6 s of FR-754; WHEN a message with a countdown is posted, its seconds SHALL be the time left to the server's schedule at that moment, not at the event's report.
- FR-757: IF images are disabled (no viewer address or browser path), THEN THE SYSTEM SHALL post the announcement at once as today.

Capture labels (viewer capture mode)
- FR-758: WHILE the viewer is in capture mode (round or full frame, any round), THE SYSTEM SHALL NOT draw the label of a conquered territory.
- FR-759: WHILE the viewer is in capture mode, THE SYSTEM SHALL draw every remaining label at its normal opacity, with no dimming of labels outside the absorber; the absorber's faction label stays pinned as in spec 039, and the map's own colour dimming of round captures is unchanged.
- FR-760: WHILE the viewer is not in capture mode, THE SYSTEM SHALL draw labels exactly as spec 039 left them (conquered labels at 45 % ramping to 100 % at close zoom).

## Non-functional requirements
- NFR-204: Discord limits hold in every reply: at most five rows per message, 25 options per menu, option labels at most 100 characters, placeholders at most 150, unique custom ids within a message; no custom id carries a faction name, user id or guild id.
- NFR-205: Anti-spoiler and privacy: the options come only from the open phase's candidates, the choosing replies are private to the member, and no capture URL, log line or cache key names a member, server or key (NFR-191 unchanged).
- NFR-206: The choosing logic (grouping, ordering, closest names, sentences) is pure and deterministic: same candidates and text, same menus; the wait for the image is tested with a fake capture and fake timers.
- NFR-207: The labels outside capture mode and the capture's framing, colours and anti-spoiler checks (spec 038 NFR-187, spec 039) stay as they are: their tests pass unchanged.
- NFR-208: Every new sentence lives in the bot's single strings module (Spanish).

## Edge cases
- Exactly 25 candidates: the single menu; 26: two menus of 13; 125: five of 25 (one message); 193: eight menus of 24 or 25 (five in the first message, three in the second); 250: ten of 25; 251: the search window.
- Names that normalise equal (two factions "Georgia"): both offered, ordered by their number as the last tie-break.
- A faction name longer than 100 characters: clipped as today.
- The phase closes while the member reads the menus: picking answers the existing "closed" sentence.
- A pick of a faction no longer a candidate: the server's `invalid-choice` sentence, as today.
- The announcement of the last round carries its image like any other; the winner announcement that follows is not delayed by an image (it has none).
- Two rounds applied close together: each announcement waits for its own image, in order; the second is not posted before the first.
- The channel is stopped while the announcement waits: as today (the wait ends by the 6 s limit at the latest).
- The capture takes longer than 6 s (cold browser, busy host): the announcement goes out as text; the image is cached but never added (a later `/ff mapa` can show it).
- Full-map captures (`/ff mapa`) follow FR-758/FR-759 too; round 0 has no conquered labels to hide, but multi-province starting factions' province labels count as conquered (spec 039 definition).

## Out of scope
- Autocomplete inside windows or menus (Discord does not offer it); a paginated browser of factions; images for history or ranking; changing the capture's own 20 s limit (spec 038 FR-718, still the cap of `/ff mapa`) or the cache of spec 038.
- Any change to the label layout algorithm or the capture speed (spec 040), or to the viewer's labels outside capture mode.
- Translating the interface (i18n).

## Done criteria
- All FR/NFR traced to tests written first; `npm test` and `npm run typecheck` green.
- Fake-Discord flow tests: 26, 50, 125 and 193 candidates (menus, order, split, two messages, pick), 251+ (window, miss with closest names, several matches), `/ff predict faction:` unchanged; announcement with image, capture failure and 6 s timeout (text alone), the countdown of the next prediction message corrected for the wait, refused image post (second post without it), event order while waiting, images disabled.
- Viewer tests: capture mode drops conquered-territory labels and does not dim labels; non-capture drawing unchanged.
- Real captures (dev map and `world-countries`, one land conquest, one full map) before/after under `.claude/review/041/`, shown with the before/after slider widget.
- `Status: implemented`, spec archived to `specs/archive/041-discord-rounds-ux/`; `MEMORY.md`, `docs/board.md` (also row 039 marked merged #109) and `docs/lessons/bot.md` updated.

## Open questions
- Resolved (user, 2026-11-28): "faction names only" means hiding the labels of conquered territories; the labels of independent single-territory countries stay (they stand in for the faction name when its label fades at close zoom).
- Resolved (user, 2026-11-28): the cap of menus is 250 over two private messages, and the wait for the image is 6 s with the countdown corrected, to protect the prediction window.
- None open.
