# social-core (Quipu server)

The server the Quipu apps talk to. It runs on your home machine next to a Matrix homeserver and
the mautrix bridges, keeps its own small SQLite store, and turns Matrix into the API in
[../docs/server-api.md](../docs/server-api.md). Rust: axum, tokio, reqwest, rusqlite.

```
 Quipu app ──HTTP + WebSocket──► social-core ──Matrix client API──► homeserver ──► bridges ──► WhatsApp, Instagram…
             (device token)      (this folder)   (one Matrix account:   (continuwuity)  (mautrix, stage 2)
                                                  the owner's)
```

## What works (stage 1)

- Logs in to Matrix as the owner, keeps the session, long-polls `/sync`, joins rooms it is invited to.
- Every route in the API file: chats with recent messages, send, schedule (sent when due, checked
  every 10 s), mark read with or without a read receipt (`m.read` or `m.read.private`), mute,
  priority, modes, and blocking.
- Live events over `/v1/events`: new messages, typing, read receipts, chat changes.
- Hide (the quiet block): adds the person to the owner's Matrix `m.ignored_user_list` and drops the
  chat. They are never told.
- One chat is one Matrix room. A room with a bridge puppet (`@whatsapp_…`, `@telegram_…`) gets that
  platform; a plain Matrix room is `mx`.

## What works (stage 2: WhatsApp)

- mautrix-whatsapp runs next to the Matrix server. `GET /v1/bridges` reports it: `unlinked` until
  an account is linked, then up or down from the bridge's own login state.
- Linking from the app: Settings, Connected apps, Connect. social-core asks the bridge for a QR
  login, draws the QR as SVG and waits for the phone to scan it (the code refreshes by itself).
  No password ever passes through Quipu; the phone approves the link.
- Bridge bots and their command rooms are hidden; " (WA)" is dropped from contact names (the
  platform shows as a badge).

Not yet: other bridges, real platform blocks (`501`), merging one person's rooms from several apps
into one chat, photos, the AI fields (`flag`, `wait`, `suggest`).

WhatsApp may ban accounts that look automated, and a linked device drops after the phone has been
offline for 14 days. Quipu only reads and sends what you do.

## Try it locally

You need Rust, Node 20+ and Docker.

```bash
cd server
cp .env.example .env          # fill in random values (see below); git ignores .env
docker compose -f dev/compose.yml --env-file .env up -d     # a local Matrix server on 127.0.0.1:6167
# the first account on a new server needs the one-time token the server prints in its log:
docker compose -f dev/compose.yml --env-file .env logs | grep "registration token"
MATRIX_FIRST_TOKEN=<that token> node dev/maya.mjs setup   # the owner and a test person, Maya, who opens a chat
cargo run                     # social-core on 127.0.0.1:8787
```

Random values for `.env`, for example:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Then point the app at it: in the repo root, `.env.local` with

```bash
VITE_QUIPU_SERVER=http://127.0.0.1:8787
VITE_QUIPU_TOKEN=<one of QUIPU_TOKENS>
```

and `npm run dev`. Play Maya from a terminal:

```bash
node dev/maya.mjs say "are we still on for tonight?"
node dev/maya.mjs typing
node dev/maya.mjs read        # Maya reads your latest message: the app shows it as read
node dev/maya.mjs last
```

### Add the WhatsApp bridge

```bash
node dev/bridge-setup.mjs     # writes dev/whatsapp/config.yaml + registration (git ignores both) and registers it
docker compose -f dev/compose.yml --env-file .env --profile bridges up -d whatsapp
```

Then restart social-core and press Connect next to WhatsApp in the app. It needs
`WA_PROVISION_URL` and `WA_PROVISION_SECRET` in `.env` (see `.env.example`).

## Settings

All from the environment (or `server/.env`):

| Name | Meaning |
|---|---|
| `QUIPU_LISTEN` | Address to serve on. Default `127.0.0.1:8787`. On the home server, bind to the Tailscale address only. |
| `QUIPU_DB` | SQLite file. Default `quipu-server.sqlite`. |
| `QUIPU_TOKENS` | Comma-separated device tokens, at least 24 characters each. One per device; remove one to revoke it. |
| `QUIPU_ORIGINS` | Browser origins allowed by CORS. Default: the Vite dev server and the Tauri app. |
| `QUIPU_MCP_TOKENS`, `QUIPU_MCP_READ_TOKENS` | Tokens for AI apps at `/mcp`: full access, and reading only ([../docs/mcp.md](../docs/mcp.md)). Both empty: `/mcp` is off. |
| `QUIPU_MCP_SENDS_PER_MIN` | How many messages and other outgoing actions all AI apps together may do in a minute. Default 10. |
| `MATRIX_URL`, `MATRIX_USER`, `MATRIX_PASSWORD` | The owner's Matrix account. |
| `WA_PROVISION_URL`, `WA_PROVISION_SECRET` | The WhatsApp bridge's provisioning API and its shared secret (16+ characters). Leave out to run without WhatsApp. |

## Checks

```bash
cargo test
```

## Layout

```
src/main.rs     start-up, the shared App, the scheduled-send loop
src/config.rs   settings and the constant-time token check
src/api.rs      the REST routes and the device-token check
src/mcp*.rs     the MCP server for AI apps: protocol and tokens, the tool list, running tools, reading and search
src/ws.rs       live events (token in the first frame)
src/sync.rs     the Matrix sync loop
src/matrix.rs   the Matrix client calls social-core uses
src/bridges.rs  bridge status and QR login through the bridges' provisioning API
src/store.rs    SQLite: rooms, messages, settings, scheduled messages
src/model.rs    wire shapes, matching src/core/types.ts in the app
src/address_book.rs  the owner's contacts, from the apps and the phone
src/start_chat.rs  opens a chat with a contact on an app they had none on
src/when.rs     time labels and schedule parsing
dev/            local Matrix server (compose.yml) and the Maya test helper
```
