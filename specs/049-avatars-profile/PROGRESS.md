# Spec 049 — Progress

## 2026-12-16 — Draft spec written
- Created `specs/049-avatars-profile/spec.md` (Full SDD, FR-844..FR-864, NFR-238..NFR-244) covering Discord avatars with initial fallback (top bar badge, lobby player list, ranking panel), amendment to spec 048 FR-842 for avatar hash exposure, privacy/anti-spoiler rules, performance on large rankings, account deletion behaviour, and Profile Variant A (modal on desktop, bottom sheet on mobile, map thumbnails on recent matches).
- Open questions OQ1–OQ3 documented with recommendations.
- No product code changed.
- **Branch**: `feat/049-avatars-profile`. **State**: `spec.md` drafted and pushed, awaiting user approval and OQ1–OQ3 answers. **Next step**: after approval, write `plan.md` and `tasks.md` and stop for plan approval.

## 2026-12-16 — Spec approved; plan and tasks drafted
- Updated `specs/049-avatars-profile/spec.md` to `Status: approved 2026-12-16` with OQ1–OQ3 answered (all recommendations accepted; FR-859 updated with lobby/in-match top bar badge access).
- Created `specs/049-avatars-profile/plan.md` (3 milestones: M1 Protocol + Server, M2 Web avatars, M3 Web Profile Variant A + visual verification; schema v7 additive index `results_by_player`, live avatar enrichment never persisted in `events`, `GET /account/profile`).
- Created `specs/049-avatars-profile/tasks.md` (10 tasks T1–T10 covering FR-844..FR-864 and NFR-238..NFR-244).
- No product code changed.
- **Branch**: `feat/049-avatars-profile`. **State**: `plan.md` and `tasks.md` drafted and pushed, awaiting user approval. **Next step**: after plan approval, start M1 (`medium-core` implementer, T1–T4).

## 2026-12-16 — Plan and tasks approved
- Updated `specs/049-avatars-profile/plan.md` to `Status: approved 2026-12-16` (user: "Sí, apruebo").
- Planning phase complete; no product code written.
- **Branch**: `feat/049-avatars-profile`. **State**: `spec.md`, `plan.md`, and `tasks.md` all approved and pushed. **Next step**: launch M1 implementer (`medium-core`) for T1–T4 (protocol + server avatars & profile), then `strong` review.
