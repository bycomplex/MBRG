# Spec 048 — Progress

## 2026-12-13 — scope and draft spec
- `scope.md`: four specs in order (048 accounts, 049 uploaded maps, 050 in-browser importer, 051 community catalog), decisions D1–D8, security risks. User accepted every recommendation.
- `spec.md`: draft of 048 accounts (Discord OAuth2 `identify`, server sessions, `discord:<id>` web players, admins from env). FR-816..FR-842, NFR-231..NFR-237. Two open questions (OQ1 deletion keeps played matches, OQ2 30-day sessions).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: spec draft waiting for user approval; next step: on approval, write `plan.md` + `tasks.md` and stop for approval again.

## 2026-12-13 — spec approved, plan and tasks drafted
- User approved the spec ("apruebo 048"; OQ1, OQ2 = recommendations). Scope D4 gains a global storage cap for 049.
- Amendment FR-843 (signed-in web join to a `discord`-owned match), needed by FR-830 and the done criteria because spec 018 FR-496 closes owned matches to joins; plan PD3 reads FR-816 as "off only when all four OAuth variables are absent, a partial set stops the start". Both pending the user's confirmation.
- `plan.md` (3 milestones) and `tasks.md` + `tasks-M1..M3.md` (T1–T14).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: plan and tasks waiting for approval; next step: on approval, implement M1 (`medium-core`), stop for review.

## 2026-12-13 — plan approved
- User approved the plan: "apruebo plan 048"; FR-843 confirmed ("vale tio"), PD3 confirmed ("ok"). FR-816 reworded to the PD3 rule (partial OAuth settings stop the start; all absent = off).
- No code, no tests run.
- Branch `feat/048-community-maps`; state: plan approved, M1 not started; next step: implement M1 (T1–T7 in `tasks-M1.md`) at tier `medium-core` in its own session on this branch (own `npm install`), tests first, stop at the end of M1 for a `strong` review.
