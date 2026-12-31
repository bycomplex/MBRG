# Deploying FactionFall

How to run the real stack — game server, Discord bot and viewer web app — on a
small Linux VPS. It mirrors the code exactly: every variable named here is read
by `apps/server/src/service/settings.ts` or `apps/bot/src/core/env.ts`, and every
default named here is a constant in those files.

**Secrets** (constitution rule 5) live only in environment variables: never
committed, never logged. Both apps validate themselves by printing variable
*names*, never values. Everything below uses placeholders like `<generate-one>`.

## Prerequisites

- **Node >= 24** (`.nvmrc` pins 24). The server uses `node:sqlite` (built in).
  For systemd, install Node from NodeSource so `npm` is at a fixed path.
- A **checkout** of this repo on the VPS, then `npm install` from the root.
- A **Discord application** with a bot token: Developer Portal -> New
  Application -> Bot -> Reset Token. You never need privileged intents.
- A **public origin** for the game server (e.g. `https://game.example.com`) and
  one for the viewer (e.g. `https://mbrg.example.com`). TLS comes from a reverse
  proxy; the server itself keeps listening on localhost.

Sanity-check the platform before anything else:

```sh
npm run check -w @mbrg/server     # prints "check ok"
```

## Credentials

A credential is 22–256 characters of `[A-Za-z0-9_-]` (base64url) with at least
128 bits of entropy. A value made only of hex digits is read as hex, so it
needs **32 or more** characters. Generate either way:

```sh
openssl rand -hex 32                                            # 64 hex chars
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

You need two: the **operator credential** (full control of the server) and the
**discord client credential** (the bot). A third, for the viewer's internal test
client page, is optional and dev-only.

## The game server

Run from the repo root: `npm run start -w @mbrg/server` (`tsx src/main.ts`).

Two variables are required; the rest have defaults:

| Variable | Meaning | Default |
|---|---|---|
| `MBRG_OPERATOR_CREDENTIAL` | operator credential; the only one that may create running matches directly | **required** |
| `MBRG_MAPS` | JSON object of map id -> package folder (holds `map.json`, `ids.png`, `presentation.json`), e.g. `{"dev":"/opt/mbrg/maps/dev","spain-provinces":"/opt/mbrg/maps/spain-provinces","world-countries":"/opt/mbrg/maps/world-countries"}`. Predefined packages are committed under `maps/` (`dev`, `spain-provinces`, `world-countries`). Ids: `[a-z0-9-]{1,64}`. Use **absolute** paths: a relative path resolves from `apps/server`, the npm workspace cwd, and a wrong one fails map validation. | **required** |
| `MBRG_CLIENTS` | JSON array of `{"namespace":"...","credential":"..."}`. Namespace `[a-z0-9]{1,16}`, `player` is reserved; duplicate namespaces/credentials, or a client credential equal to the operator's, are refused at start. | none |
| `MBRG_DATABASE` | SQLite file path (or `:memory:`). Put it somewhere backed up. | `mbrg.sqlite` (cwd) |
| `MBRG_HOST` / `MBRG_PORT` | listener bind. Keep `127.0.0.1` and put the reverse proxy in front. | `127.0.0.1` / `8787` |
| `MBRG_ALLOWED_ORIGINS` | comma-separated origins allowed to send credentialed (Bearer) cross-origin requests, matched exactly, e.g. `https://mbrg.example.com`. Credential-free reads are open to any origin (see Viewer). | none |
| `MBRG_PUBLIC_MAPS` | map ids (each in `MBRG_MAPS`) that may be used for public creation — the bot's `/ff create`. Empty or absent: public creation is **off**. | none |
| `MBRG_FORCED_PHASE_SECONDS` | forced-absorber phase span, 1–3600. The hand run used 10. | 5 |
| `MBRG_MAX_RUNNING_MATCHES` | cap of running matches. | 20 |
| `MBRG_MAX_PLAYERS` | most players one match holds, 1–10000. | 200 |
| `MBRG_TRUSTED_PROXY_HOPS` | reverse proxies in front of the listener. **Set to 1** behind one nginx/Caddy so anonymous rate limits see the real address. | 0 |
| `MBRG_PUBLIC_*`, `MBRG_MAX_OPEN_LOBBIES`, `MBRG_MAX_PUBLIC_RUNNING`, `MBRG_LOBBY_EXPIRY_HOURS` | public-creation bounds: `MIN_INTERVAL` (30, must exceed `MIN_PHASE1`+`MIN_PHASE2`), `MIN_PHASE1` (10), `MIN_PHASE2` (5), `MAX_INTERVAL` (3600), open-lobby cap (50), running-public cap (20), lobby expiry in hours (24). | as listed |
| `MBRG_LIMIT_*` | per-minute rate limits: commands 600, reads 1200, submissions 30, advances 30, anonymous 120, streams 50, anonymousStreams 5, createSource 5, createAll 30, joinSource 20, joinMatch 120. | as listed |

Invalid settings: the server prints `invalid settings: <names>` and exits 1.
Logs are JSON lines with closed events only (`{"event":"listening","port":8787}`);
SIGINT/SIGTERM flush and stop it within 5 s.

**Creating matches is the bot's job**: `/ff create` in Discord, which needs
`MBRG_PUBLIC_MAPS` set. The operator credential can also create a running match
directly (`POST /matches`), but a normal deployment never does.

A minimal production set (the values of the verified hand run, with fake
credentials):

```sh
MBRG_OPERATOR_CREDENTIAL=<generate-one>
MBRG_MAPS={"dev":"/opt/mbrg/maps/dev"}
MBRG_CLIENTS=[{"namespace":"discord","credential":"<generate-one>"}]
MBRG_PUBLIC_MAPS=dev
MBRG_FORCED_PHASE_SECONDS=10
MBRG_DATABASE=/var/lib/mbrg/mbrg.sqlite
MBRG_TRUSTED_PROXY_HOPS=1
```

## Accounts: sign-in with Discord (spec 048)

Optional. With it on, a visitor can sign in with Discord (the `identify` scope only: id, display name, avatar) and join
matches from the web as `discord:<id>`, the same player the bot plays as. Nothing else changes while it is off.

**On or off.** The four variables below are all absent: sign-in is **off** (every account route answers `404`, the viewer
shows no control, `GET /config` says `"signIn":false`). All four present and valid: **on**. Some present: the server refuses to
start (`invalid settings: <names>`). Turning it on or off is an env change and a restart; nothing else is needed.

| Variable | Meaning | Default |
|---|---|---|
| `MBRG_DISCORD_CLIENT_ID` | Client ID of the Discord application (a 17 to 20 digit id). | none |
| `MBRG_DISCORD_CLIENT_SECRET` | Client Secret of the same application. **Secret**: only in the environment, never committed, never logged; the server keeps no Discord token after the sign-in. | none |
| `MBRG_DISCORD_REDIRECT_URI` | The address Discord sends the browser back to: `https://<host>/api/auth/callback` (https; plain http only for localhost). Its path minus `/auth/callback` (here `/api`) is the `Path` of the session cookie. | none |
| `MBRG_VIEWER_ORIGIN` | Exact origin of the viewer, e.g. `https://<host>`. Sign-in returns only to it, and a cookie-carrying write from any other `Origin` is refused (`forbidden-origin`). | none |
| `MBRG_SESSION_DAYS` | session lifetime, 1 to 90. | 30 |
| `MBRG_ADMIN_IDS` | comma-separated Discord user ids that are admins (17 to 20 digits each). | none |
| `MBRG_LIMIT_SIGNIN` / `MBRG_LIMIT_ACCOUNT` | per-minute, per-source limits: sign-in start and return (20), account deletion (5). | as listed |

**Create the Discord application (you, once).**

1. In the Discord Developer Portal create an application (any name; it is what the sign-in screen shows).
2. OAuth2 -> General: copy the **Client ID**; reset and copy the **Client Secret** (it is shown once; enter it straight into the environment, nowhere else).
3. OAuth2 -> Redirects: add exactly `https://<host>/api/auth/callback` (the value of `MBRG_DISCORD_REDIRECT_URI`). Discord compares it character by character.
4. Enter the four variables in the environment of the **server** app (Coolify: the `factionfall-server` env UI) and restart it. Check: `curl -s https://<host>/api/config` ends with `"signIn":true`.
5. Try it: open the viewer, `Entrar con Discord`, authorise, and you come back signed in. For admins, add your own Discord user id to `MBRG_ADMIN_IDS`.

**Things that bite.**

- **Same site, in practice same origin.** The session cookie is `HttpOnly`, `Secure` (except plain-http localhost) and `SameSite=Lax`, so viewer and server must be **same-site** or the browser drops it. The viewer also calls the server with credentials, and the server never sends `Access-Control-Allow-Credentials` (spec 008 FR-286): accounts work only when the viewer and the server share **one origin**, as in the production layout (server under `/api` of the viewer's domain). A split-origin setup, such as `npm run dev` (viewer on :5173, server on :8787), shows the sign-in control but cannot complete a sign-in without a proxy that makes them one origin.
- **The redirect path is the cookie path.** Changing the prefix of `MBRG_DISCORD_REDIRECT_URI` (for example `/api` to `/v2`) changes the cookie `Path`: every browser that holds the old cookie is signed out until that cookie expires (`MBRG_SESSION_DAYS`). Changing only the host or scheme keeps the prefix.
- **Schema v6 is not reversible.** The accounts and sessions tables raise the database `user_version` to 6. An older server refuses a database it does not know, so rolling back to a pre-048 build needs `PRAGMA user_version = 5;` set by hand on the file (the new tables are then simply ignored). Back the file up first; there is no automatic downgrade.
- **Secrets.** The Client Secret and the session cookies are credentials. Logs name closed events only and never hold a token, a code, the secret or a Discord user id.

## Private maps: users' own maps (spec 052)

Optional and **off by default**. With it on, a signed-in account can upload a map package (made in the browser) and keep it
private: stored on the server volume, validated off the main loop, never listed in `/maps`. Milestone 1 added the storage;
milestone 2 adds matches on those maps, reachable only by their link, and the viewer reads them. Creating maps in the browser
comes in milestone 3. Off, nothing new can be created and predefined maps behave as before.

**On or off.** `MBRG_USER_MAPS=1` turns it on; absent, empty or `0` is off. On needs sign-in on (the four `MBRG_DISCORD_*` /
`MBRG_VIEWER_ORIGIN` variables) and a folder; otherwise the server refuses to start (`invalid settings: MBRG_USER_MAPS`). Off:
the `/account/maps` routes (upload, list, delete, files, new version, discard, create a match) answer `unknown-path` like any
invented path and `GET /config` is unchanged; on: `/config` gains `"userMaps":true`. An env change and a restart; nothing else.
The switch gates new maps, uploads and matches only: `GET /matches/:id/map` (and `/map/:file`, `private, no-store`) stays, private
matches already created keep running, and while the user-maps folder exists the hourly sweeps keep honouring deletions.

| Variable | Meaning | Default |
|---|---|---|
| `MBRG_USER_MAPS` | `0` / `1`. | off |
| `MBRG_USER_MAPS_DIR` | folder of the uploads. Default: `user-maps` beside the database (`/data/user-maps` on Coolify, the volume). A `:memory:` database needs it. | beside the database |
| `MBRG_USER_MAPS_MAX_UPLOAD_MB` | largest upload body, 1 to 256. | 16 |
| `MBRG_USER_MAPS_MAX_SIDE` | longest side of `ids.png`, 64 to 4,096 px. | 4,096 |
| `MBRG_USER_MAPS_MAX_TERRITORIES` / `MBRG_USER_MAPS_MAX_FACTIONS` | caps of a package (up to 65,535 / 9,999). | 10,000 / 9,999 |
| `MBRG_USER_MAPS_PER_ACCOUNT` / `MBRG_USER_MAPS_ACCOUNT_MB` | maps and megabytes one account keeps. | 10 / 100 |
| `MBRG_USER_MAPS_UPLOADS_PER_DAY` | accepted uploads per account per 24 h; charged only when an upload is stored. | 5 |
| `MBRG_USER_MAPS_TOTAL_MB` | volume for all user maps (every version a match still needs counts). Full: new uploads get `storage-full`; nothing is ever deleted by itself. | 5,120 (5 GiB) |
| `MBRG_VALIDATOR_HEAP_MB` / `MBRG_VALIDATOR_TIMEOUT_SECONDS` / `MBRG_VALIDATOR_QUEUE` | the validator child: heap cap (64 to 4,096), time limit (1 to 300), uploads waiting behind the one running (the next gets `validator-busy`). | 384 / 15 / 4 |
| `MBRG_LIMIT_UPLOAD` | uploads per minute per account and per source. | 6 |

Every value is checked even while the switch is off; a bad one names its variable and the server does not start. The
`u-<26 letters or digits>` shape is reserved for private maps: a predefined map id of that shape in `MBRG_MAPS` is refused.

**Volume layout.** Under the folder: `staging/` (uploads being received or validated; removed at start and, when older than
an hour, every hour) and `maps/<mapId>/<versionId>/` (`map.json`, `ids.png`, `presentation.json`; the names are random ids,
never the map's name). The folder is part of the data to back up with the database: a stored map is a row **and** a folder.

**Disk and memory.** Plan for the 5 GiB cap on top of the database (a 16 MiB upload becomes about as many bytes on disk), and
for **1x the size of the database file free before the first start of this version**: the migration first writes
`<database>.pre-v8` with `VACUUM INTO`. The validator is one child process per upload, run one at a time, capped at 384 MB of
heap (its resident memory is a bit more; measure it on the host) and gone when the answer is sent, so leave the server
container room for it beyond its own ~60 MB. Measured here (`apps/server/scripts/validator-perf.ts`, by hand):
1,000 territories, 640 x 400 px: median 0.47 s; 1,024 territories at 4,096 x 4,096 px: median 1.1 s, p95 1.2 s; listing 10 maps
3 ms. Run the script again on the host after the deploy and record the free memory (`node --import tsx scripts/validator-perf.ts [--large]`
from `apps/server`; it uses a temporary folder and an in-memory database, and touches neither the volume nor the real
database).

**Deploy check (the merge deploys and migrates by itself).** Before: free disk (at least the size of the database file, plus
the 5 GiB if the switch will be turned on) and free memory on the host. After the merge: `GET /api/config` unchanged (no
`userMaps` member), `PRAGMA user_version` is `8`, `<database>.pre-v8` exists next to the database, and one Discord match runs.
While the switch is off the start logs the same events as before.

**Schema v8 and the copy.** The first start on a file at version 1 to 7 writes `<database>.pre-v8` (a full, valid copy; an
existing copy is never overwritten; if it cannot be written the server does not migrate and does not start, and the file is
untouched). **The copy holds account data: delete it 7 days after the deploy**, once nothing needs the way back
(`rm /data/mbrg.sqlite.pre-v8`).

**Rollback, in order.**

1. Switch it off: `MBRG_USER_MAPS=0` and restart. Version 8 without user maps behaves as version 7. First tool; keeps everything.
2. Fix forward: patch and redeploy. Preferred over going back.
3. Last resort, **only before the switch has ever been on**: an older server refuses a version 8 file (`unknown-schema-version`), so
   stop the server, set `PRAGMA user_version = 7;` on the database file (or restore `<database>.pre-v8` and lose what was written
   since), then deploy the older image. The new tables stay unused; the old lobby purge and account deletion still work (the
   cascades exist for this). With the switch ever on, the older server would halt running private matches (`map-changed`) and list
   them, so do not.

**Things that bite.**

- **Upload time.** The listener allows an upload 60 s in total (65 s request timeout), and Coolify's Traefik cuts a whole request at 60 s by default: 16 MiB needs about 2.3 Mbit/s up. A normal request body keeps its own 30 s.
- **Deleting an account** keeps its maps until the next sweep (hourly) and removes them then; a match that already uses one of its versions keeps that version's files until the match is purged.
- **Logs** hold closed events only: `user-map-saved`, `user-map-deleted`, `upload-refused {reason}`, `validator {busy|timeout|out-of-memory|crashed}`, `user-maps-sweep {counts}`. No account id, map id, name or path.

## English map names: rolling back

New maps hold optional `nameEn` / `shortNameEn` in `presentation.json`. A version from before them does not know those fields:

- an older **viewer** refuses to load a map that holds them, private maps already stored included (the server does not
  re-check them when it serves them), and its library rejects the regenerated library files (the same happens in a tab
  left open across the deploy: reload it);
- an older **server** refuses uploads that hold them (`presentation-unknown-field`). The new viewer then retries without
  them, so that map is saved with its original names only.

So once maps with English names exist, fix forward instead of rolling back past this version. If you must go back, those
maps have to be created again with the older viewer; predefined maps are unaffected (their English names live in
`names-en.json`, which an older version ignores).

## Flag licences, credits and Wikimedia Commons (spec 052 M4)

With `MBRG_USER_MAPS=1`, a signed-in user can attach flags to a map from the built-in verified catalogues, drawn stripes, their own file, or a Wikimedia Commons file chosen in the browser.

- **Outbound HTTPS (server).** The server calls only `https://commons.wikimedia.org/w/api.php` to verify a `wikimedia-commons` flag's original SHA-1 and licence metadata (`apps/server/src/service/commons.ts`: strict host allowlist, no redirects, 5 s timeout, 1 MiB reply cap, 10 requests per minute per account). It never calls `upload.wikimedia.org` or any other external host. When uploads are validated, `commons.wikimedia.org` must be reachable from the server; if it is not, a `wikimedia-commons` upload is refused as `unverified-flag-licence` and charges no upload quota.
- **Browser hosts.** The viewer's browser requests `https://commons.wikimedia.org` (search and file page) and `https://upload.wikimedia.org` (the chosen original file), only when the user searches or picks a flag (`apps/web/src/ui/commons-flags.ts`). Search thumbnails load from `https://upload.wikimedia.org` or `https://thumb.wikimedia.org` (what the API's `thumburl` names), parsed in `apps/web/src/core/commons-search.ts`. User networks need HTTPS access to all three hosts for the Wikimedia flag picker to work; requests send no cookies or referrer and the file is capped at 2 MiB.
- **Public credits page.** `apps/web/public/credits.html` is published as `/credits.html` at the viewer root, with no sign-in and no API route. It lists the CC BY / CC BY-SA flags of the built-in regional catalogue with author, licence and Commons source, and is linked from the map's credit detail and from the bot's round/final embeds (`<MBRG_VIEWER_URL>/credits.html`). Keep it publicly reachable and outside any login wall; the default web server serves it as a static file.
- The world/1815 built-in catalogue holds PD/CC0 flags only (209 world flags, including 16 official dependency flags added 2026-12-27, so no extra credit rows). Regional catalogue cells and any atlas containing them are distributed under their CC BY / CC BY-SA licence; the rest of the game is not.

## Backups (off site, encrypted)

While the `MBRG_BACKUP_*` variables are set, the server backs itself up once a day to a Cloudflare R2 bucket. It does it
itself (it holds the database exclusively, so nothing else can copy it): no program, cron job or script on the host.

**In a backup:** a checked copy of the database, the imported maps (`maps/` beside the database) and the files of every
private map version the database names. **Not in it:** the predefined maps (they are in the repo), uploads in flight
(`staging/`), the **bot's state** (`factionfall-bot-data`), the **Coolify environment variables and secrets**, and the proxy
configuration (the IP list). Keep those somewhere else.

The object is encrypted before it leaves the machine for a key only you hold (X25519 + AES-256-GCM). The server has the
public half: it can write backups and never open one.

| Variable | Value |
|---|---|
| `MBRG_BACKUP_ENDPOINT` | `https://<account id>.r2.cloudflarestorage.com` (no bucket, no trailing `/`) |
| `MBRG_BACKUP_BUCKET` | the bucket name |
| `MBRG_BACKUP_ACCESS_KEY_ID`, `MBRG_BACKUP_SECRET_ACCESS_KEY` | the R2 API token's S3 credentials |
| `MBRG_BACKUP_PUBLIC_KEY` | printed by the key script |
| `MBRG_BACKUP_PING_URL` | optional: the healthchecks.io ping address of the check |

All absent: off. The first five go together; a partial or invalid set stops the start and names the variables.

### Setting it up

1. **Keys**, on your own computer (from `apps/server`, with an absolute path):
   `node --import tsx scripts/backup-keygen.ts /path/to/mbrg-backup.key`. Keep the file in two safe places off the server
   (a password manager): **without it no backup can ever be opened**. Copy the printed `MBRG_BACKUP_PUBLIC_KEY`.
2. **Bucket**, its own for this project. In R2: create it; add a **bucket lock rule** that retains every object for
   **30 days** (nothing, this server included, can delete or overwrite one before that); add an **object lifecycle rule**
   that deletes objects **31 days** after upload (the server never deletes anything). Create an API token with **Object Read
   & Write on this bucket only**, never an admin one (it could remove the lock).
3. **Alert**: a check in healthchecks.io with period 1 day and grace 6 hours, with your e-mail as its integration. A missing
   ping is the alert.
4. Set the variables on `factionfall-server` in Coolify and redeploy. Within a minute of the start: a `backup-done` line
   in the log, an object `mbrg/<UTC time>-<random>.mbrgbak` in the bucket and a green check.
5. **Try a restore** (below) with that first object, into a folder of your computer.

### How it behaves

- Once every 24 hours from the last upload; a restart takes no extra one, and an overdue one runs 10 s after the start.
- A failure is retried after 5, 15 and 60 minutes and then every 3 hours. No upload, no ping.
- The volume keeps one unencrypted copy, `/data/backup/latest.sqlite`, replaced only by a new one that passed
  `integrity_check`. It is as sensitive as the database. It needs free space for twice the database.
- Log events (closed; no name, address or key): `backup-done {files, bytes}`, `backup-failed {stage, status?, error}`,
  `backup-incomplete {missing, files, bytes}` (uploaded, but a private map the database names has no complete folder: no
  ping; look at the volume), `backup-ping-failed`.
- One upload is at most about 5 GiB (a single `PUT`). With more private maps than that the upload fails (`TOO_LARGE`) and
  needs a multipart upload, which is not written.
- Measured here (`apps/server/scripts/backup-perf.ts`, by hand; a 17 MB database, Windows, local sink): with 20 MB of maps
  a run took under 1 s, the server's timer (the match clock) was late by 21 to 61 ms at worst (14 to 21 ms idle) and the
  worst database write took 59 ms (3 to 11 ms idle); with 500 MB of maps, 4 s and 36 ms at worst.

### Restoring a backup

1. Download the object from the R2 dashboard.
2. On your computer, from `apps/server`, into an empty folder:
   `node --import tsx scripts/backup-restore.ts /path/object.mbrgbak /path/mbrg-backup.key /path/empty-folder`
   It decrypts, checks and unpacks; a wrong key or a changed or cut file leaves the folder empty. Exit code 2 means a
   private map version is named but not in the backup (it prints which).
3. **Accounts deleted after that backup come back**, with their maps, and so do sessions signed out since. Before copying
   the database to the server, on the restored `mbrg.sqlite` run `PRAGMA foreign_keys = ON;` then `DELETE FROM sessions;`
   (everyone signs in again) and `DELETE FROM accounts WHERE discord_id = '<id>';` for each account to delete again. The
   log only says that a deletion happened, not whose: compare with the accounts of the old database if it can still be
   read, or ask the people concerned. Anything else written after the backup (matches, predictions, uploads) is lost.
4. Stop the server. Move the whole content of its volume aside, **including `mbrg.sqlite-wal` and `mbrg.sqlite-shm`** (an
   old write-ahead log next to a restored database damages it). Copy the content of the restored folder to the volume root
   (`mbrg.sqlite`, `maps/`, `user-maps/`), owned by uid 1000. With `MBRG_USER_MAPS_DIR` set, `user-maps/` goes there.
5. Start it and check `GET /api/config`, the match list and one private map. Running matches resume and their overdue
   steps run at start.

## The Discord bot

Run from the repo root: `npm run start -w @mbrg/bot`.

| Variable | Meaning |
|---|---|
| `DISCORD_TOKEN` | the bot token from the Developer Portal. **required** |
| `MBRG_SERVER_URL` | the game server origin, e.g. `http://127.0.0.1:8787` (same host) or `https://game.example.com`. Trailing slashes are trimmed. **required** |
| `MBRG_DISCORD_CREDENTIAL` | the bot's client credential. **required** — and the same value must appear in the server's `MBRG_CLIENTS` with namespace `discord`: the pair is configured **twice, identical**, once on each side. Player ids become `discord:<user id>`. |
| `MBRG_BOT_STATE_FILE` | path of the bot's JSON state (channels followed, last matches, chosen server languages keyed by community key). A missing file is an empty state; writes are atomic (temp file + rename). **required** |
| `MBRG_VIEWER_URL` | the viewer's public base address, e.g. `https://mbrg.example.com`. Announcements link to `<viewer>?match=<id>&round=N&spectate=1`. Without it the bot posts no viewer links. With `MBRG_CHROME_PATH` it also turns map images on (below). optional |
| `MBRG_CHROME_PATH` | absolute path of the `chrome-headless-shell` executable. With `MBRG_VIEWER_URL` it turns on the map images (spec 038): the image of each round and `/ff map`. Missing either one: images are off, the bot logs `[bot] images-disabled` once at start and everything else works as before. optional |
| `MBRG_CHROME_NO_SANDBOX` | `1` starts Chrome with `--no-sandbox`. Only for a container whose host blocks unprivileged user namespaces (Chrome then dies with `No usable sandbox!`), as on the Coolify host. Any other value keeps the sandbox. optional |

A missing variable prints `Falta la variable de entorno <NAME>.` (operator console
lines stay in Spanish) and exits 1 — no connection is attempted. On success it prints
`Bot listo.` and registers its slash commands globally on the application.

### Language and commands

The bot speaks English and Spanish. Public messages (announcements, embeds,
buttons, history, ranking, board, images) use the Discord server's language:
English until someone who can manage the channel runs `/ff language` and picks
English or Español. Private replies, menus, modals and autocomplete use the
member's Discord locale (`es-*` Spanish, anything else English). A change
applies from the next message, including a running match; old messages are not
rewritten and their buttons keep working. The chosen languages live in the
state file keyed by the community key (the SHA-256 of the server id, never the
raw id); old state files load with English.

Slash commands are registered with English base names and descriptions, plus
Spanish localizations for `es-ES` and `es-419` (options and choices included).
The base subcommands are `/ff create`, `/ff start`, `/ff stop`, `/ff board`,
`/ff predict`, `/ff history`, `/ff ranking`, `/ff map` (Spanish `/ff mapa`) and
`/ff language` (Spanish `/ff idioma`). Option values already in use are kept.
Only channel managers may run `/ff language`, and its confirmation is private.

Map captures open the viewer with `lang=<server language>`; the capture cache
and queue are keyed by match, round, frame and language, so the same match
followed by servers in different languages gets one image per language.

The console lines (`Bot listo.`, missing variables) stay as they were and are
not translated.

**Rollback:** a bot older than this version cannot read a state file that has the
`languages` key (nor the `community` fields on followed/last entries), so remove
that key (and those fields) from the state file before rolling back.

### Map images (spec 038)

The bot takes screenshots of the viewer's capture mode (`<viewer>?capture=1&match=<id>&round=<k>&frame=round|full&lang=en|es`) with `puppeteer-core` and
`chrome-headless-shell`; `lang` is the server's language. The browser starts for a capture and closes after 10 s without one, so an idle bot holds no browser. The viewer must be a
build that includes the capture mode and must read the same game server the bot uses.

```sh
# on the bot host, once (any folder the bot user can read; a pinned version is better than `stable`)
npx @puppeteer/browsers install chrome-headless-shell@stable --path /opt/mbrg/chrome
# prints the executable path, e.g.
#   /opt/mbrg/chrome/chrome-headless-shell/linux-<version>/chrome-headless-shell-linux64/chrome-headless-shell
MBRG_CHROME_PATH=<that path>
```

On Linux install the shared libraries Chrome needs (Debian/Ubuntu: `libnss3 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libgbm1 libasound2 libxcomposite1 libxdamage1 libxrandr2`)
and run the bot as a non-root user (Chrome's sandbox needs user namespaces). WebGL runs in software (SwiftShader): expect a few seconds and a few hundred
MB per capture (see `specs/archive/038-discord-round-images/PROGRESS.md` for the measured figures). The bot also needs **Attach Files** in the channel
(it adds the image to its own announcement by editing it).

**Invite**: Developer Portal -> OAuth2 -> URL Generator, scopes
`bot` + `applications.commands`, permissions **Send Messages**, **Embed
Links**, **Attach Files**, **Read Message History** (the bot sends announcements, posts embeds —
falling back to plain text if a channel lacks the permission — and fetches its
own board messages to disable their buttons). Intents: **Guilds only**; enable
no privileged intents (no message content, no member data). The manage commands
(`create`, `stop`, `language`) check **Manage Channels on the invoking member**,
not on the bot — grant that role to whoever should manage matches in a channel.

## The viewer

**Production**: bake the server origin at build time, then serve the static
output with any file server (the same nginx/Caddy works):

```sh
VITE_MBRG_SERVER=https://game.example.com npm run build -w @mbrg/web
# serve apps/web/dist
```

Without `VITE_MBRG_SERVER` a production build falls back to the page's own
origin, so only bake nothing if viewer and server share one origin.

CORS: the viewer's reads (match list, states, records, map files, event stream)
carry no credential, so the server answers them from **any** origin. Only a page
that sends the Bearer header cross-origin needs `MBRG_ALLOWED_ORIGINS` on the
game server — in practice the internal test client below, if you host it.

`VITE_MBRG_WEB_CREDENTIAL` exists only for that internal test client page (a
form to submit predictions from the browser): put it in
`apps/web/.env.local`, which git ignores, and never in a production build.

**Development alternative**: `npm run dev` (Vite on :5173) talks to
`http://127.0.0.1:8787` by default — the server's own host and default port —
so a local server and a dev viewer need no configuration at all.

## Production: Coolify (factionfall.bycomplex.dev)

The live deployment runs on Coolify (https://coolify.bycomplex.dev), project
`factionfall`, environment `production`, from `agarcial16/MBRG` branch `main`
through the GitHub App (a push to `main` redeploys). Three applications:

| App | Coolify uuid | Build | Address |
|---|---|---|---|
| `factionfall-web` (viewer) | `5ktyvvtpv5fiis9lzopm302h` | Railpack static, publish `/apps/web/dist`, nginx | `https://factionfall.bycomplex.dev` |
| `factionfall-server` | `zdzbz91ck79h4cawa658eccc` | Dockerfile `deploy/server.Dockerfile`, port 8787, consistent container name | `https://factionfall.bycomplex.dev/api` (Traefik strips `/api`) |
| `factionfall-bot` | `8kdvzgswv7m3dnqn44nda42p` | Dockerfile `deploy/bot.Dockerfile` (includes chrome-headless-shell) | no domain |

**One origin.** The server's routes live at the root, and the viewer joins
`VITE_MBRG_SERVER` and a path by plain concatenation, so the server is mounted
under `/api` of the viewer's own domain: `VITE_MBRG_SERVER=https://factionfall.bycomplex.dev/api`
(build-time variable of the web app). Viewer and server share one origin, so no
CORS setting is needed for the play page; `MBRG_ALLOWED_ORIGINS` is still set to
the viewer origin.

**Volumes.** `factionfall-server-data` is mounted at `/data` on the server: the
SQLite database (`MBRG_DATABASE=/data/mbrg.sqlite`, set in the Dockerfile) and
the imported map packages that are never committed, under `/data/maps/<folder>`.
The predefined maps ship in the image under `/app/maps`. `factionfall-bot-data`
is mounted at `/data` on the bot (`MBRG_BOT_STATE_FILE=/data/bot-state.json`).
To add an imported map: copy its folder into the server volume
(`/var/lib/docker/volumes/<volume>/_data/maps/` on the host, owned by uid 1000),
add it to `MBRG_MAPS` (and `MBRG_PUBLIC_MAPS`), and restart the server app.

**Environment** (Coolify env UI; secrets live only there):

- server: `MBRG_OPERATOR_CREDENTIAL` (random, generated at setup), `MBRG_CLIENTS`
  (the `discord` client), `MBRG_MAPS` (the five maps: `dev`, `spain-provinces`,
  `world-countries` from `/app/maps`; `spain-municipios`, `world-1815` from
  `/data/maps`), `MBRG_PUBLIC_MAPS` (all five), `MBRG_ALLOWED_ORIGINS`,
  `MBRG_TRUSTED_PROXY_HOPS=1`, `MBRG_FORCED_PHASE_SECONDS=10`. Host, port and
  database path come from the Dockerfile.
  Sign-in with Discord (optional, spec 048; see "Accounts"): `MBRG_DISCORD_CLIENT_ID`,
  `MBRG_DISCORD_CLIENT_SECRET`, `MBRG_DISCORD_REDIRECT_URI=https://factionfall.bycomplex.dev/api/auth/callback`,
  `MBRG_VIEWER_ORIGIN=https://factionfall.bycomplex.dev`, optionally `MBRG_ADMIN_IDS`.
  Off-site backups (optional, see "Backups"): `MBRG_BACKUP_*`.
- bot: `DISCORD_TOKEN`, `MBRG_DISCORD_CREDENTIAL` (same value as in
  `MBRG_CLIENTS`), `MBRG_SERVER_URL=http://zdzbz91ck79h4cawa658eccc:8787` (the
  server container on the Docker network, not the public address),
  `MBRG_VIEWER_URL=https://factionfall.bycomplex.dev`. `MBRG_CHROME_PATH`,
  `MBRG_CHROME_NO_SANDBOX=1` and the state file come from the Dockerfile (the
  host blocks the user namespaces Chrome's sandbox needs).
- web: `VITE_MBRG_SERVER` (build time).

### Access restriction (private testing)

The viewer and `/api` answer only to an IP list; anyone else gets `403`, so match
links shared in Discord open only for listed addresses. It is enforced by the
Coolify proxy (Traefik 3), not by the app, and has two parts:

1. **The list**: `/data/coolify/proxy/dynamic/factionfall-allow.yaml` on the
   host (also editable in Coolify: Servers -> localhost -> Proxy -> Dynamic
   Configurations). Traefik reloads it on save: no restart, no redeploy. The
   real addresses live only there, never in the repo.

   ```yaml
   http:
     middlewares:
       factionfall-allow:
         ipAllowList:
           sourceRange:
             - <owner-public-ip>/32
             - 10.0.1.1/32   # this server: the bot's captures
   ```

   `10.0.1.1` is the gateway of the `coolify` Docker network: the bot loads the
   viewer through the public address and reaches the proxy with that source.
   Without it the round images and `/ff map` fail. Other containers on the
   same host share it; outside clients keep their own address (IPv4 and IPv6).

2. **The hook**: in the custom container labels of `factionfall-web` and
   `factionfall-server` (Coolify -> app -> General -> Container Labels), the
   `https-0-<uuid>` router lists `factionfall-allow@file` first in
   `middlewares`. To edit labels, "Readonly labels" is off on both apps; Coolify
   keeps them across redeploys. Turning it back on, or resetting the labels to
   default, **removes the restriction**. A later change of domain needs the
   labels edited by hand.

- **Your IP changed** (most home connections): edit the `/32` line. Find the
  current one with `ssh <host> 'echo $SSH_CLIENT'` (first field). Mobile data is
  a different address and is refused unless added.
- **Open to everyone**: first replace `sourceRange` with `0.0.0.0/0` and `::/0`
  (immediate). To remove it for good, then delete `factionfall-allow@file,` from
  both apps' labels, redeploy both, and only then delete the file. Deleting the
  file while a label still names it takes the site down (`404`).
- **Check**: `curl -s -o /dev/null -w '%{http_code}' https://factionfall.bycomplex.dev/api/config`
  prints `200` from a listed address and `403` from any other (run it on the
  host itself for a quick unlisted source: it arrives with the server's public
  address).

The bot is not affected otherwise: it calls the server over the Docker network,
not through the proxy.

## Keeping it up: systemd

Two units, one per process. Keep the environment in files **outside the repo**,
readable only by the service user, so no checkout, backup or log ever touches
them:

```sh
sudo install -o mbrg -g mbrg -m 600 /dev/null /etc/mbrg/server.env
sudo install -o mbrg -g mbrg -m 600 /dev/null /etc/mbrg/bot.env
# paste each environment block above into its file
```

```ini
# /etc/systemd/system/mbrg-server.service
[Unit]
Description=MBRG game server
After=network-online.target

[Service]
User=mbrg
WorkingDirectory=/opt/mbrg
EnvironmentFile=/etc/mbrg/server.env
ExecStart=/usr/bin/npm run start -w @mbrg/server
Restart=on-failure
# the server flushes on SIGTERM within 5 s
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/mbrg-bot.service
[Unit]
Description=MBRG Discord bot
After=network-online.target mbrg-server.service

[Service]
User=mbrg
WorkingDirectory=/opt/mbrg
EnvironmentFile=/etc/mbrg/bot.env
ExecStart=/usr/bin/npm run start -w @mbrg/bot
Restart=on-failure
# the bot disconnects on SIGTERM
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
```

`/opt/mbrg` is the repo checkout; with Node from nvm instead of NodeSource,
replace `/usr/bin/npm` with the absolute path of that Node's `npm`. Then:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now mbrg-server mbrg-bot
```

For a plain VPS without Coolify; the Coolify deployment above uses the
Dockerfiles in `deploy/` instead.

## TLS

Do not hand-roll TLS. Put nginx or Caddy in front: one vhost proxies
`https://game.example.com` to `http://127.0.0.1:8787`, another serves
`apps/web/dist` for the viewer; both get automatic certificates (Caddy by
default, nginx with certbot). Remember `MBRG_TRUSTED_PROXY_HOPS=1` on the
server.

## Verify it works

Mirrors the hand-run checks of 2026-11-19/20 (with throwaway credentials):

1. `npm run check -w @mbrg/server` prints `check ok`.
2. The server log shows `{"event":"listening","port":8787}` (nothing else at
   start unless it recovers matches).
3. `curl http://127.0.0.1:8787/config` answers `200` with your public-creation
   config: `{"maps":["dev"],...,"enabled":true}`.
4. The bot log shows `Bot listo.`; stopping it with a missing variable instead
   prints only that variable's name.
5. `/ff create` in a Discord channel announces a lobby, and its viewer link
   opens the waiting map. `/ff language` with `Español` switches that server's
   public messages to Spanish from the next message on.
6. Stop the server (`systemctl stop mbrg-server`) and open the same viewer
   link: the page shows its own failure notice — no crash, no leaked detail.
   Start it again and the viewer recovers.

## Adding a map

Map packages (`map.json`, `presentation.json`, `ids.png`) are built offline on
local files with the `import-map` command in `@mbrg/build-map`. It opens no
network connection, and neither the server nor the viewer runs it or accepts
uploads. Exit status is `0` on success, `1` on failure (one JSON error per line
on stderr, nothing written in the output folder), and `2` on usage error.

### Before you start: CRS, geometry and licences

- **Reprojection and simplification**: the importer accepts only GeoJSON
  `FeatureCollection` files of `Polygon` / `MultiPolygon` geometries in degrees
  (`CRS84`, `EPSG:4326` or `EPSG:4258`) and never reprojects, simplifies or
  repairs geometry (`projected-crs` at extraction, `coordinates-not-degrees` at
  import). If a source is in a projected coordinate system (for example UTM
  metres) or too dense for the 256 MiB / 20,000,000-position caps, reproject or
  simplify it first with outside tools (such as `ogr2ogr -t_srs EPSG:4326` or
  `mapshaper`) before importing.
- **Licences**: a source dataset's licence travels with every map package built
  from it. Keep any required attribution or share-alike terms with your
  deployment, and do not commit licensed sources or large generated maps to the
  repository.

### Operator steps

1. **Extract (only when the source is a shapefile)**: convert a `.shp` (with
   its `.dbf` beside it, plus optional `.cpg` and `.prj`) into a GeoJSON source.
   If neither `.cpg` nor `--encoding` names an encoding (`utf-8`,
   `windows-1252` or `iso-8859-1`), extraction fails with
   `unknown-dbf-encoding`.

   ```sh
   npm run import-map -w @mbrg/build-map -- extract --shp=<file.shp> --out=<file.geojson> [--keep=<name,...>] [--encoding=<utf-8|windows-1252|iso-8859-1>] [--round=<6..15>]
   ```

2. **Inspect the source and generate a draft curation**: print feature counts,
   skipped null geometries, coordinate bounds, property types, uniqueness (key
   candidates) and sample values. Pass `--draft` to write a starter curation
   file (it refuses an existing file or a package folder holding `map.json`; an
   unedited draft always fails import with `invalid-curation`).

   ```sh
   npm run import-map -w @mbrg/build-map -- inspect --source=<file.geojson> [--draft=<file.json>]
   ```

3. **Write the curation file**: edit the draft JSON to set `columns.key`,
   `columns.name`, optional `context` sources (other land drawn as background),
   `select` / `exclude`, `params` (`side`, `margin`, `minPieceSize`,
   `projection`: `laea`, `equal-earth` or `robinson`, optional `gapFill`, optional `tiling`), per-unit
   overrides (`units`), grouping (`territoryBy`, `territoryNames`, `factions`,
   `factionBy`), `seas` seeds, and optional `insets`.

   > **Date-ranged / multi-period sources**: units are formed by `columns.key`
   > **before** `select` filters run. In a multi-period collection (one feature
   > per entity and period), key by a **per-period** unique property (such as a
   > feature id), not a country code shared across periods — otherwise features
   > from different periods merge into one unit with differing date values and
   > fail with `conflicting-unit-property` regardless of the `select` date
   > filter.

4. **Import with a preview**: build the package into a new or empty output
   folder (`--out` fails with `output-not-empty` if it holds anything, so a
   listed package is never overwritten while running matches depend on it; to
   re-import a corrected map, use a new folder). `--preview` writes a PNG
   outside the output folder (default `tools/build-map/out/import-preview.png`;
   a path inside `--out` is a usage error). Even if an import fails at or after
   the pixel steps, the last computed assignment is still written to the
   preview image.

   ```sh
   npm run import-map -w @mbrg/build-map -- import --curation=<file.json> --out=<folder> [--preview[=<file>]]
   ```

5. **Review the report and preview**: check the preview PNG (borders, insets,
   sea zones, narrow straits) and the report printed to stdout, especially the
   `viewerLimits` section:
   - `requiredTextureSize` (`max(W, H, entries + 1)`): a value above **2,048**
     (`textureAbove2048`) exceeds the WebGL 2 guaranteed minimum and leaves out
     devices with a smaller texture limit (those devices show the viewer's
     capability message).
   - `factionsAbove65535` (more than **65,535** factions, raised from 255 in
     **V2** / spec 033) or `entriesAbove65535` (more than **65,535** entries):
     a package exceeding either limit is **not drawable by today's viewer**. The
     viewer **refuses it at load with a Spanish message naming the limit**
     (spec 029 / spec 033) and draws no map, instead of the internal error of
     earlier versions; listing it still gives players an unplayable map, so do
     not list it on the server. A texture above the device's maximum also stops
     with a message (follow-up **V1**, graceful refusal, is what these messages
     deliver). Follow-up **V3** (texture tiling or polygon meshes so a map larger
     than a device's texture size can still be drawn) is a queued future option,
     not a planned release (`docs/board.md`).
   - `contextGap`, `contextGapPixels`, `thinCoastFactions`: thin water (at most
     `params.contextGap` pixels wide; the default is a strip of 3.5 km at the
     map's pixel size, at most 16; 0 turns it off) between a land territory and
     other land (a context source or an unselected unit) is turned into other
     land, because two sources rarely fit along a shared border and the strip
     would otherwise be a sea zone linking every territory on that border.
     `thinCoastFactions` lists any faction whose every sea contact is thin
     water: it should be empty (an inland province in it means a sliver or a
     notch is still joined to a zone; raise `contextGap` or set `gapFill`). Set
     `params.gapFill` above the largest inland reservoir (Spain by municipalities:
     5000) so enclosed water inside the land is not a zone. A territory this leaves with no
     neighbour (an exclave such as Llívia or Kaliningrad) is linked by thin
     bridges to its (up to) 3 nearest territories within `params.exclaveReach`
     pixels (default 64; the report lists them as `exclaveBridges`); with none in
     reach the import fails as `unreachable-exclave`. An inset that holds a sea
     seed is a sea of its own (no main-map zone flows into it); `insets[i].sea`
     names the `seas` entry whose zone owns all the water of the rectangle, so
     the Canary Islands can belong to the Atlantic zone.
     Enclosed water (a lake or inland sea no zone reaches through water) joins the
     nearest zone only within `params.enclosedReach` pixels (default 250 km at the
     pixel size; 0 = no limit); farther sets become other land and are listed as
     `enclosedLakes`, so the Caspian is never part of the Indian Ocean. Give an
     inland sea a seed in `seas` to keep it as water of its own. Land with no owner
     (a null `SUBJECTO`, say) is declared with `factionBy.noOwner` (a list of values,
     `null` for an absent or empty one): it is other land, listed as `noOwnerUnits`;
     factions left inside it are linked by the exclave rule, so raise
     `exclaveReach` if the import fails with `unreachable-exclave`.
   - **Sea tiles** (spec 035): the importer splits every sea zone of the curation
     into many small sea tiles, so factions on different continents stop being
     neighbours through one giant zone. It is **on by default**; `"tiling": false`
     in `params` turns it off (the package is then exactly the one of the importer
     without tiling). `"tiling": {}` or no member means the defaults: about
     `min(600, 2 x land territories)` tiles, small near a coast, twice as wide in
     the open sea, four times as wide far from any land. Tune it with
     `params.tiling.targetTiles` (the tile count asked for), `tileKm` (the coast
     tile in km; it replaces the search), `openTileKm`, `farTileKm`, `coastBandKm`,
     `reachKm`, `maxTiles` (a guard, default 10,000: `too-many-tiles`), and
     `zones` (a sea's name to its own coast tile in km; `0` keeps that sea as one
     entry). The report's `tiling` section prints the values in force, the tiles
     per sea, the tile areas, `maxFactionsPerTile`, merged tiles and how many tiles
     got a real name. More entries raise `requiredTextureSize` (entries + 1) and may
     raise the viewer-limits warnings: read them before listing the map.
   - **Tile names** (`params.tiling.names`): without it a tile is named after its
     sea plus a number (`Mar Oeste 3`). With `{ "file": <path relative to the
     curation>, "nameProperty": ["name_es", "name"] }` pointing at a GeoJSON of named
     polygons (the committed Natural Earth marine areas,
     `tools/build-map/data/marine-ne/ne_10m_geography_marine_polys.geojson`, public
     domain; see its README for the licence and provenance), each tile takes the
     name of the polygon that covers most of it (the smallest polygon wins a pixel,
     so a bay never swallows its sea), such as "mar de Alborán" or "Golfo de León";
     a tile outside every polygon keeps its sea's name, and a name used by several
     tiles is numbered (`mar de Alborán 12`). A `laea` map ignores polygons with a
     vertex beyond 90 degrees of arc from its centre (the great oceans). The names
     file is read like a context source and its SHA-256 is in the report; its licence
     travels with the map like any source's.
   - `paletteExhaustedFaction`: the first faction for which the viewer's colour
     assignment fails. The shipped viewer colours up to 65,535 factions with its
     20-colour curated palette plus a procedural last resort (spec 033 FR-646),
     so this stays a defensive guard for a custom finite theme; supply explicit
     `color` values in `factions` if it ever appears.

6. **List the package on the server**: copy the output folder (`map.json`,
   `presentation.json`, `ids.png`) onto the VPS, add its map id and **absolute**
   path to `MBRG_MAPS` (for example
   `{"dev":"/opt/mbrg/maps/dev","spain":"/opt/mbrg/maps/spain"}`), and
   optionally add the id to `MBRG_PUBLIC_MAPS` so Discord `/ff create` offers
   it. Restart the server (`systemctl restart mbrg-server`) and check
   `GET /config` if the map is public.
