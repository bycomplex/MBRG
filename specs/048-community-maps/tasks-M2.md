# Tasks 048 — M2 Playing as discord:<id>
- [ ] **T8. Protocol.** FR-818, FR-829, FR-842
  - Done when: `PublicConfig.signIn`, the `Me` reply and `JoinReply.playerId = discord:<snowflake>` round-trip through encoders and readers; web and bot config readers accept the new key; new error kinds are closed.
- [ ] **T9. Join with a session.** FR-829, FR-830, FR-831, FR-843
  - Done when: tests show a signed-in join on an open match, a rejoin that rotates the token (old refused), a join to a discord-owned match, refusal on another namespace's match, and unchanged signed-out joins.
- [ ] **T10. Predictions in owned matches.** FR-832, FR-842
  - Done when: a web player token predicts in a discord-owned match and the result counts for `discord:<id>` alongside the bot's submissions; public reads expose only id and display name.
