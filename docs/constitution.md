# MBRG Constitution

1. **Minimal stack.** TypeScript + Vite + Three.js (WebGL). Every new dependency needs a written justification and user approval.
2. **Agree before building.** Normal and sensitive work (see `AGENTS.md`, Workflow) needs the user's yes to the summary or the one-page plan before any code. If the code and what was agreed diverge, fix one of them in the same PR.
3. **Logic apart from interface.** `shared` and `sim` are pure and deterministic: seeded RNG, no I/O, no DOM, no `Math.random()` or `Date.now()`. The UI only consumes their state.
4. **Tests with what exists.** Every `sim` rule has a test using the existing runner (Vitest); no extra test or mocking libraries are installed. The affected tests are green before every commit, and the full suite (`npm test`) is green in CI before every merge.
5. **User data protected.** Tokens, Discord ids and predictions are never committed or logged. Secrets live in environment variables. A future round never reaches the client.
6. **Language.** Code, comments, docs and commits in English. The UI is in English and Spanish, with all UI text in a single module holding both catalogues; the browser picks the language at startup, and the Discord bot picks it per server for public messages and per member locale for private replies.
