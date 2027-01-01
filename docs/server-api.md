# Server API (what social-core implements)

social-core lives in [../server](../server). It implements every route below except real platform
blocks (`501`), and one chat is one Matrix room. Stage 2 adds the WhatsApp bridge and linking it.

The app talks to one server, **social-core**, which runs on your home machine next to a Matrix
homeserver and the mautrix bridges. This file is the whole contract: the client side lives in
`src/core/server.ts` and the shapes in `src/core/types.ts`. Change all three together.

## Transport

- Base URL: `VITE_QUIPU_SERVER`, for example `http://quipu-home:8787`. Serve it only on your private
  network or Tailscale, never on the public internet.
- REST under `{base}/v1`, JSON in and out.
- Auth: `Authorization: Bearer <device token>`. Issue one token per device and revoke each one
  separately.
- Errors: any non-2xx status with a short text body. The app shows a toast and keeps the previous
  state.
- Live updates: a WebSocket at `{base}/v1/events`. The first frame from the client is
  `{"type":"auth","token":"..."}`. After that the server sends one `ServerEvent` JSON object per
  frame. The client reconnects with backoff (1 s doubling to 30 s). Events sent while it was
  disconnected are not replayed: after a reconnect the client reloads `GET /chats` and applies
  each chat as a `chat` event.

## Routes

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| GET | `/chats` | – | `Chat[]` | Sorted by server order; the app re-sorts by the owner's choice |
| GET | `/chats/{id}` | – | `Chat` | With recent `msgs` |
| POST | `/chats/{id}/messages` | `{ text, pf, replyTo? }` | `Message` | Sends through the bridge for platform `pf`; `replyTo` = id of the message it answers |
| POST | `/chats/{id}/sticker` | `{ id or msg, pf?, replyTo? }` | `Message` | A saved sticker by `id`, or the sticker of message `msg` |
| POST | `/chats/{id}/gif` | `{ id, title, replyTo? }` | `Message` | A GIPHY GIF or sticker by its id |
| POST | `/chats/{id}/file?name=…[&w=&h=&text=&pf=&replyTo=]` | the file | `Message` | A photo, video, audio or document |
| POST | `/chats/{id}/voice[?wave=&pf=&replyTo=]` | the recording (webm, mp4 or ogg) | `Message` | A voice message. The server turns it into Ogg Opus, which the apps show as a real voice message, and measures its length. `wave`: loudness, up to 100 whole numbers 0 to 100 with commas between |
| POST | `/chats/{id}/messages/{mid}/react` | `{ key }` | 204 | Adds the owner's emoji `key` under the message, or removes it if already there |
| GET | `/chats/{id}/messages/{mid}/call-link` | – | `{ url }` | For a message with `call`: the address that opens the person in their app (`wa.me`, `ig.me`, `t.me`). `404` when the bridge knows no number or user name, or in a group |
| GET | `/media/{server}/{mediaId}?s=…[&w=&h=]` | – | the file | No device token: `s` is the signature from `Media.src`/`thumb`. Passes `Range` through for video. `w`/`h` = thumbnail |
| POST | `/chats/{id}/scheduled` | `{ text, at, typing?, delay? }` | `Message` (`sched: true`) | social-core sends it at `at`. `at` may be `when:reply`, `when:read` or `when:typing`: it then waits for the other person to do that, and `delay: [min, max]` (seconds, up to 3600) adds a wait after it happens: the same number twice is exact, a range picks a random time in it. `typing: { secs, rewrite }` (1 to 900 s): the other person sees "typing…" for that long first; `rewrite` adds pauses by itself; `pauses: [[from, to], …]` (seconds from the start) sets them exactly |
| GET, PUT | `/speech/config` | `{ cloud?, url?, model?, key?, removeKey? }` | `{ cloud, url, model, hasKey, onServer, ready }` | Which engine turns sound into text. The key is never sent back |
| POST | `/speech/dictate?lang=` | raw audio | `{ text, raw, tidied, lang }` | Dictation: the words, with filler sounds taken out by the AI model when one is set up |
| POST | `/chats/{id}/messages/{mid}/transcript?as=` | | `{ text, lang }` | The words of a voice message or audio file (kept after the first time). Incoming ones of up to 10 minutes are written out as they arrive and carry it as `Message.words`, so this is for the others and for ones still in work. The words also come live as `transcript` events. The language of each piece is worked out by itself; `as=he` hears it again in the language the owner picked |
| POST | `/chats/{id}/typing` | `{ on }` | 204 | The owner is writing (or stopped). Nothing goes out while they appear offline or a show runs |
| POST | `/typing/suggest` | `{ text }` | `{ secs, pauses, why, ai }` | A typing plan for this message: the AI model judges how long a person would write it and how much they would stop and start (`ai: false`: no model, from the length alone) |
| POST | `/chats/{id}/typing/show` | `{ secs, rewrite }` | `{ until }` | Shows "typing…" with no message. GET reads it (`until: null` when none), DELETE stops it |
| POST | `/chats/{id}/read` | `{ receipt }` | 204 | `receipt: false` = mark read only in Quipu, no read receipt to the platform |
| PATCH | `/chats/{id}` | `{ muted?, prio? }` | 204 | Quipu-side settings |
| POST | `/chats/{id}/block` | `BlockScope` | 204 | See below |
| GET | `/modes` | – | `Modes` | |
| PATCH | `/modes` | `Partial<Modes>` | `Modes` | Reach, duration, appear offline, soft landing |
| GET | `/bridges` | – | `Bridge[]` | One per bridge set up on the server: `{ pf, up, since?, unlinked? }`. `unlinked: true` = running, no account linked yet (not "down") |
| POST | `/bridges/{pf}/login` | – | `LoginStep` | Starts a QR login: `{ id, done: false, qr }`, `qr` is SVG text. `404` if that app isn't set up |
| POST | `/bridges/{pf}/login/{id}/wait` | – | `LoginStep` | Blocks until the phone scans (`done: true`) or the code changes (new `qr`). `502` with the bridge's words on failure |
| POST | `/bridges/{pf}/login/{id}/cancel` | – | 204 | Called when the owner closes the QR |

### Adding a contact's account on another app

- `POST /v1/people/find` `{ q, pf? }` returns a `ContactCandidate` (`{ user, pf, name, photo?, chat?, handle? }`): the person
  a phone number, profile link or user name points at. With `pf`, `q` is read as that app's user name or number. `400` with
  a sentence for the owner when nobody matches, `502` when the app didn't answer. WhatsApp takes a number with its country
  code; Instagram a user name; Telegram a user name, or a number saved in the owner's Telegram contacts. TikTok's bridge
  has no search, so TikTok always answers `400`.
- `POST /v1/people/{user}/chat` `{ other }` returns the `Chat` with the account `other`, made through its bridge when there
  is none, and links `other` to `user`'s contact. Nothing is sent to the other person. If the chat can't be opened (`502`,
  or `400` for an account the owner hid or blocked), nothing is linked.

## Events (`ServerEvent`)

| type | payload | When |
|---|---|---|
| `message` | `chatId`, `message` | A new incoming or outgoing message |
| `typing` | `chatId`, `typing` | The other side starts or stops typing |
| `read` | `chatId`, `messageId` | They read your message |
| `bridge` | `bridge` | A bridge goes down or comes back |
| `transcript` | `chatId`, `messageId`, `text`, `lang`, `done` | A recording is being written out: all its words so far (each event replaces the last). The server cuts it at pauses into pieces of up to 30 seconds and sends one or two events for each. Also sent for recordings nobody asked for; the one with `done` is the finished text |
| `chat` | `chat` | Anything else about a chat changed (flags, AI state, unread count) |

## Blocking

`BlockScope` is one of:

- `{ "kind": "hide" }`: the person is hidden from Quipu forever, and the other side is never told.
  social-core adds their Matrix puppet user to the owner's `m.ignored_user_list` and also drops
  them from its own lists. Nothing reaches the platform, so they keep seeing their messages as
  delivered.
- `{ "kind": "platform", "pf": "wa" }`: a real block on that platform, through the bridge. Bridge
  support varies; check each bridge's commands before you rely on it. Where a bridge cannot block,
  answer `501` and the app tells the owner to block in that platform's own app.
- `{ "kind": "everywhere" }`: a real block on every platform the person is on. Where a bridge cannot
  block, answer with a partial result. Platforms do not notify the blocked person; they only notice
  that you can no longer be reached there.

Real blocks act on the outside world, so the app asks the owner to confirm first.

## MCP (AI apps)

`POST /mcp` is a Model Context Protocol server for AI apps, with its own tokens (a device token does not open it, and
an MCP token does not open `/v1`). Its tools call the routes in this file, so a route that changes shape changes its
row in `server/src/mcp_tools.rs` too. See [mcp.md](mcp.md).

## Mapping to Matrix (implementation notes for social-core)

- `Platform` comes from the bridge's puppet users in the room (`@whatsapp_…` → `wa`, `@telegram_…` →
  `tg`). A plain Matrix room with no bridge is `mx`.
- Messages are Matrix events: `Message.id` is the event id, so the echo of a message the app just
  sent is recognised and not shown twice.
- `read` with `receipt: false` sends a private receipt (`m.read.private`): it clears unread on
  every device of the owner without telling the other side.
- A phone call in the other app is a message with `call: { kind?, end?, secs? }` (`kind` voice or video, `end` missed,
  declined or ended). A field is absent when that app's bridge does not say: WhatsApp only reports that a call came in,
  never how it ended. `t` keeps the bridge's own words for older apps.
- One Quipu `Chat` is one *person*, who may span several bridged Matrix rooms (`pfs`). social-core
  merges them; `Message.pf` says which room a message came through.
- `prio`, `label`, `muted`, `receipts`, `dndPass` and `aiOff` are Quipu settings. Store them in
  social-core (or in Matrix room account data), never on the platforms.
- AI fields (`flag`, `wait`, `suggest`) come from social-core's AI step. The app only displays them.

## Clips (TikTok and Instagram videos)

A message whose text or link preview holds a TikTok video or Instagram post/reel link carries `clip`: the link,
cleaned of tracking (`https://www.instagram.com/reel/ABC`). Nothing is fetched until the owner asks:

- `POST /v1/clips {url}` (device token) fetches the video once with yt-dlp (`QUIPU_YTDLP`, default `yt-dlp`;
  optional `QUIPU_YTDLP_COOKIES`), keeps it in `QUIPU_CLIPS_DIR` (default `clips/`) and answers
  `{url, video, text?, author?, likes?, commentCount?, views?, comments: [{who, t, likes?}]}` (top 30 comments
  by likes). 400 for any other link, 502 when the site would not give the video. One fetch at a time, 100 MB cap,
  3 minute limit. Prefers H.264 video (HEVC does not play in every browser). TikTok needs yt-dlp's
  curl_cffi add-on (`pip install "yt-dlp[default,curl-cffi]"`) and gives no comment text, only the count.
- `GET /v1/clips/{key}/video?s=…` (signed like media, supports Range) plays it.

## Message info

`GET /v1/chats/{id}/messages/{mid}/info` (device token): when a message was sent, delivered and read, times in ms.
`{me, at, status?, sent?, got?, seen?, told?, people?: [{name, photo?, delivered?, read?}]}`. Your message: `status`
(sent, delivered, read, failed; none when sent from another device), `sent` (reached the platform), `people` (per
person: delivered and read). Their message: `got` (reached your server), `seen` (you read it, on any device),
`told` (they got your read receipt). Times are kept from 2026-11-28 on; a receipt only dates messages up to 3 days
older than itself.

## Push (notifications with the app closed)

Web Push: RFC 8030, payload encrypted per RFC 8291 (the push service sees only ciphertext), signed
with the server's VAPID key (RFC 8292), made on first use and kept in the store.

- `GET /v1/push/key` -> `{ key }` (base64url public key for `pushManager.subscribe`)
- `POST /v1/push/subscribe { subscription }` the browser's `PushSubscription.toJSON()`; https endpoints only; the newest 20 are kept
- `POST /v1/push/unsubscribe { endpoint }`
- `POST /v1/push/test` -> `{ devices }` one test notification to every subscription

A new message from someone else (not an edit, reaction or catch-up older than 10 minutes) pushes
`{ chatId, id, title, body }` unless the chat is muted or Modes is not "Everyone". `public/sw.js`
shows it only when no Quipu window is visible (a visible one notifies by itself) and opens the chat
on tap. Endpoints answering 404/410 are dropped. `QUIPU_PUSH_CONTACT` (mailto: or https:) is the
VAPID contact. The desktop app has no Web Push: it hides in the tray when closed and keeps notifying.
The Android app has no Web Push either: when notifications are on, a foreground service
(QuipuConnection.kt, with a quiet "Quipu is connected" notification) keeps the `/v1/events` socket
open and shows the server's `notify` events (`{type:"notify", chatId, id, title, body}`, sent with
every push, already checked against mutes and Modes) while the app is off screen. It reconnects
with backoff, restarts after a reboot, and asks once to be exempt from battery saving.

## Saved contacts

`Chat.saved` (omitted when false) is true for a one-to-one chat with someone the owner saved, in that app's address book or
the phone's. The app lists them before strangers wherever the owner picks people. social-core asks each bridge for its
contacts shortly after start and then every hour, keeps the last good answer, and sends a `chat` event for each chat that
changed. WhatsApp and Telegram have an address book; the Instagram and TikTok bridges offer none.

- `GET /v1/contacts` → `[{ name, pf?, user?, photo?, chat?, phone? }]` (`SavedContact`), by name. `chat` is missing for someone
  the owner never wrote to; `user` too when only the phone knows them. Open a chat with `POST /v1/people/{user}/chat`
  `{ other: user }`, after `POST /v1/people/find` `{ q: phone, pf: "wa" }` when there is no `user`.
- `PUT /v1/contacts/phone` `{ contacts: [{ name, phone }] }` → 204. The phone's whole address book, replacing the last one; an
  empty list forgets it. The Android app sends it after the owner allows it. Numbers need a country code. A chat with one of
  these numbers takes the phone's name when the app itself has none saved. Numbers are never looked up in bulk.

## Archived chats

`Chat.archived` (omitted when false). `PATCH /v1/chats/{id} { archived }` archives or unarchives in
Quipu. The source of truth is the Matrix room tag `m.lowpriority`: the WhatsApp bridge sets it for
chats archived on the phone (`archive_tag: m.lowpriority`, `tag_only_on_create: false` in its
config), social-core reads every chat's tags at start and follows `m.tag` changes in the sync.
Archiving in Quipu does not archive on the phone (bridges cannot send tags back), and a later
change on the phone wins. Archived chats stay archived when new messages arrive and still notify
unless muted.

## Chat lists

The owner's own lists (Family, Friends, Judo...), shown as filter chips after Groups. WhatsApp's lists
do not come through the bridge, so these live only in social-core. A chat can be in several lists.

- `GET /v1/lists` → `[{ id, name, chats: [chatId] }]` in chip order.
- `POST /v1/lists {name, chats?}`, `PATCH /v1/lists/{id} {name?, chats?}` (chats replaces the whole set),
  `DELETE /v1/lists/{id}`: each answers with all lists and sends the event `{type:"lists", lists}`.
- Names are 1 to 40 characters and unique ignoring case (400 with a readable reason); at most 30 lists.
  Unknown or hidden chats are skipped.

## Hashtags

The owner's own words on a chat ("gym", "landlord"), kept only in social-core. The one-to-one chats of a person's linked accounts
share them. The app does the searching.

- `GET /v1/chat-tags` → `{ [chatId]: ["gym", "judo"] }`: every chat that has some.
- `PUT /v1/chat-tags/{chatId}` `{ tags }` replaces them on that chat and on the same person's other chats, and answers the tags as kept:
  lower case, no leading `#`, no repeats. Up to 12, 24 letters each (400).

## Photos of a person

Pictures the owner adds to a contact. The main one takes the place of the photo from the app as `Contact.photo`, `Chat.photo` in the
chats of all their linked accounts, and the face next to their messages in groups. Nothing is sent to the person or their app. The scam
check and "Same person?" keep using the app's own photo, which also stays in `Contact.accounts`.

- `GET /v1/people/{user}` has `photos: [{ id, photo, photoFull, main }]`, oldest first. No `main` among them: the app's own photo shows.
- `POST /v1/people/{user}/photos` with the image as the body (JPEG, PNG or WebP, up to 5 MB) adds one; the first becomes the main one. Up to 12 (400).
- `PUT /v1/people/{user}/photos/main` `{ id }` picks the main one; `{ "id": null }` goes back to the app's own photo.
- `DELETE /v1/people/{user}/photos/{id}` removes one. Like the owner's old profile photos, the file itself stays in the Matrix server's storage.

Each change answers with the whole `Contact` and sends a `chat` event for every chat it shows in. Linking two people joins their photos.

## Remembered dates

The server reads fresh incoming messages in one-to-one chats the AI may read (never old history, hidden chats or
chats with the AI switched off) and keeps dates people mention about their own life: a birthday, an exam, a flight.
A word check picks the messages worth showing to the AI model, so most messages never reach it. On the morning of
the day every device gets one notification.

- `GET /v1/dates` → `[{ id, chat, name, what, day, yearly, quote, inDays }]`: what comes up in the next 30 days,
  soonest first. `day` is the next occurrence (`YYYY-MM-DD`), `quote` the start of the message it came from.
- `DELETE /v1/dates/{id}` → 204: forgets one date.

## Look up

Public accounts that use the same user name as a contact. The user name comes from the bridge (never a phone number)
or from the owner. Each site gets one anonymous question, "is there a public profile with this name?"; sites that
refuse such questions come back as `open` for the owner to check. Maigret (open source; `QUIPU_MAIGRET`, default
`maigret`) adds its 500 most visited sites when it is installed, so a look up takes about a minute. No leaked data, phone, address or people-search
lookups. Nothing is linked on its own: a shared user name is a lead, not proof. A new person is looked up once
after their scam check.

- `GET /v1/chats/{id}/lookup` → `{ lookup, links }`. `lookup` (null: never run) is `{ handles, hits, summary, ts }`,
  a hit `{ site, name, handle, url, state: found|none|open, title, nameMatch }`; `links` are `{ site, handle, url, title }`.
- `POST /v1/chats/{id}/lookup` `{ handle? }` → the same, after looking again (400 for a group or a bad user name).
- `POST /v1/chats/{id}/lookup/links` `{ url }` links a hit of the last look up to the contact; `DELETE` with the
  same body unlinks. Both answer `{ lookup, links }`.

## Ask AI

- `POST /v1/ai/ask` `{ question, history?, skip?, tz? }` → `{ id }`; the answer streams as `ai` events: `{ id, text?, done, error?, read? }`.
  `read` comes with `done` and says what the answer is based on ("Read 84 messages in Judo Team, 3 Dec to 24 Dec"). `skip`: chat ids
  to leave out. `tz`: the owner's timezone (IANA name), used to date messages; the server keeps the last one it was sent.
- The server first works out which chats a question names (`ai_match.rs`): by the words of their names and tags, with typos and word
  endings, and otherwise by asking the chosen cloud model to pick from the list of chats. Those chats are read without gaps and get
  75% of the room (all of it with Ollama). A question about no chat in particular gets the newest messages of every chat.
- Who is who: the owner's messages are signed "Me" and the model is told the names other people call the owner (`ai_names.rs`, from the
  profile and the bridges). Two chats with one name become "Dana (WhatsApp)" and "Dana (Telegram)", two people in a group "Dana (…1234)".
  Reactions, poll votes and "[forwarded]" are written out.
- When the AI provider refuses or stops answering, the owner gets one `notify` per outage (`ai_health.rs`, `chatId` is empty). Unrated
  messages wait and are checked for emergencies once it is back if they are under two hours old. Those found over 15 minutes late come
  as one notification, and not at all for a chat the owner has written in since (`em_watch.rs`).
- Emergencies, dates, the send guard, the scam check and streak messages get the end of a chat in the same form (`ai_context::talk`), on the
  owner's clock.
- The model reads plain text (`ai_context.rs`): one block per chat with its app, size and description, a line per day, then
  `18:05 Omer (to Dana "who is coming?"): me too`. Photos, voice messages (with their words once transcribed), files and polls are named.

## Chat descriptions

A short text on what a chat is about, given to the AI as context. The AI writes one for each chat with five or more messages, a few
chats at a time, and refreshes it after 40 new messages when it is over three days old. Hidden and archived chats and those with AI off are left out.

- `GET /v1/chats/{id}/about` → `{ text, mine, at }`. `mine`: the owner wrote it, so the AI leaves it alone; `at`: when (ms), 0 = none yet.
- `PUT /v1/chats/{id}/about` `{ text }` (up to 1,000 letters) saves the owner's text; an empty one hands it back to the AI.
- `POST /v1/chats/{id}/about` has the AI write it now, replacing the owner's text too. 400 when AI is off or there are too few messages.
