# FactionFall Discord bot (operator guide)

The bot lets a Discord channel follow one public FactionFall match: it announces each round as an embed, members predict with buttons,
and `/ff board` shows a paged leaderboard. Specs: `specs/archive/012-discord-bot` and `specs/archive/017-bot-embeds`.

## Run

Set these environment variables, then `npm run start -w @mbrg/bot` from the repository root.

| Variable | Required | Meaning |
| --- | --- | --- |
| `DISCORD_TOKEN` | yes | The bot token of your Discord application. Never commit it. |
| `MBRG_SERVER_URL` | yes | Base address of the MBRG server. |
| `MBRG_DISCORD_CREDENTIAL` | yes | The `discord` client credential of the server. |
| `MBRG_BOT_STATE_FILE` | yes | Path of the small JSON file where the bot keeps its followed matches (keep it out of git). |
| `MBRG_VIEWER_URL` | no | Base address of the viewer; without it the announcements carry no "Ver en el visor" link. |

## Invite the bot to a server

In the [Discord developer portal](https://discord.com/developers/applications), open your application, then **OAuth2 > URL Generator**:

1. Scopes: `bot` and `applications.commands`.
2. Bot permissions (permission integer `84992`):
   - **View Channels**
   - **Send Messages**
   - **Embed Links** (spec 017: without it the bot still announces everything, but as the plain text of spec 012 and logs one
     `embed-links-missing` warning per channel; the leaderboard also falls back to text)
   - **Read Message History** (needed to disable the leaderboard buttons after 5 minutes)
3. Open the generated URL and choose the server.

The bot needs no privileged gateway intent (it uses `Guilds` only). A channel manager (Discord permission **Manage Channel**) runs
`/ff create`; only the member who ran it can start the match. The same permission is needed for `/ff stop` and `/ff language`.

If a channel overrides the permissions of the bot role, grant **Embed Links** and **Read Message History** in that channel too.

## Commands and language

- `/ff create`: open a public match in this channel.
- `/ff start`, `/ff stop`: start or stop following the match.
- `/ff predict`: predict in the open phase (autocomplete on the faction).
- `/ff board`, `/ff history`, `/ff ranking`: leaderboard, finished matches and server ranking.
- `/ff map`: the current map as a private image (needs images on).
- `/ff language`: channel managers choose English or Español for this server; the confirmation is private.

Base command names and descriptions are English; Spanish localizations are registered for `es-ES` and `es-419` (`/ff mapa`, `/ff idioma`, ...).
Public messages (announcements, embeds, buttons, history, ranking, board, images) use the server's language, English until changed with
`/ff language`. Private replies, menus, modals and autocomplete use the member's Discord language (Spanish if their locale starts with
`es`, otherwise English). A language change applies from the next message, also in a running match; old messages are not rewritten and
their buttons keep working. The choice is stored in the state file keyed by the community key, never the raw server id.

## What members see

- Each announcement (round opened, victim revealed, round applied, scored phase, match finished, match halted) is an embed with its
  own color and no image. Mentions never ping.
- `/ff board` posts the leaderboard in the channel, 10 rows per page, with **Previous** and **Next** (localized). Only the member who
  ran the command can page it; anyone else gets a private sentence. After 5 minutes its buttons are disabled.
- When a match finishes the bot posts the winner and then the public leaderboard (page 1). Any member can press its buttons and
  gets a private page with their own "Your place" line; the public message never changes.
- After a bot restart the old leaderboard buttons are no longer served: a press gets a private "expired" sentence. Announcement
  resume is unchanged.
