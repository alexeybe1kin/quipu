# Quipu

One calm inbox for every messenger: WhatsApp, Instagram, Telegram, Discord and TikTok. There are no
feeds, only people. Quipu runs on Windows, macOS, Linux, Android and in the browser, all from one
codebase.

The name comes from the *quipu*, the knotted cord that Inca relay runners carried between towns: a
message system without letters. Quipu ties all your threads into one cord.

## How it fits together

```
 ┌──────────────── your devices ────────────────┐        ┌──────── home server (e.g. Raspberry Pi) ────────┐
 │  Quipu app (this repo)                       │        │                                                  │
 │  ┌────────────────────┐  invoke  ┌────────┐  │ HTTPS  │  social-core ── Matrix homeserver ── bridges ──► │ WhatsApp
 │  │ React UI (webview) │ ───────► │  Rust  │  │  + WS  │  (owner API)    (continuwuity)      (mautrix)    │ Instagram
 │  │  src/ui, src/state │          │  core  │  │◄──────►│                                                  │ Telegram
 │  │  src/core/backend  │          │ SQLite │  │        │                                                  │ Discord …
 │  └────────────────────┘          └────────┘  │        └──────────────────────────────────────────────────┘
 └──────────────────────────────────────────────┘           reached over Tailscale; never exposed publicly
```

- **UI** (`src/`) is React 19 and TypeScript, drawn by the system webview: WebView2 on Windows,
  Android System WebView, WKWebView on Apple. The app ships no browser engine, so the installer is a
  few MB and it starts fast.
- **Rust core** (`src-tauri/`) is the Tauri 2 shell plus an on-device cache (SQLite with FTS5
  full-text search). The app opens with the last known chats at once and searches messages offline.
- **Backend layer** (`src/core/backend.ts`) is the only way from the UI to the outside world. It
  picks one of two implementations:
  - `mock.ts`: sample people and chats. It runs with no server and is the default.
  - `server.ts`: talks to **social-core** on your home server over HTTP and WebSocket.
- **Server** (`server/`) is **social-core**, a separate Rust program that runs on your home machine.
  It sits in front of a Matrix homeserver and the mautrix bridges. The app never talks to Matrix or
  the bridges directly; social-core turns them into the small API in
  [docs/server-api.md](docs/server-api.md). How to run it, with a local Matrix server and a test
  person to chat with: [server/README.md](server/README.md).

## Quick start

You need Node 20+ and Rust (stable, through rustup). On Windows you also need the Visual Studio C++
Build Tools and WebView2, which is built into Windows 11. Android also needs the SDK, NDK and JDK
from Android Studio.

```bash
npm install
npm run dev            # web only, http://localhost:1420, sample data
npm run tauri dev      # desktop window with the Rust core, hot reload
```

### Connect to your server

Copy `.env.example` to `.env.local` and set:

```bash
VITE_QUIPU_SERVER=http://quipu-home:8787   # your social-core address (a Tailscale name works)
VITE_QUIPU_TOKEN=...                       # device token from social-core
```

If `VITE_QUIPU_SERVER` is unset, the app uses the sample data. To try the real thing on one
computer, start the local test server from [server/README.md](server/README.md) and use
`VITE_QUIPU_SERVER=http://127.0.0.1:8787`. Git ignores `.env.local`. Never
commit server addresses or tokens: this repo is meant to be public.

[docs/server-api.md](docs/server-api.md) lists what social-core must answer: about a dozen REST
routes and one WebSocket. A server written in any language works if it implements that file.

## Build

| Target | Command | Output |
|---|---|---|
| Web (static site, installable as a PWA) | `npm run build` | `dist/` |
| Windows / macOS / Linux | `npm run tauri build` | `src-tauri/target/release/bundle/` (`.msi`, `.exe` setup) |
| Android (debug APK) | `npm run tauri android build -- --apk --debug` | `src-tauri/gen/android/app/build/outputs/apk/` |
| Android (live on a phone or emulator) | `npm run tauri android dev` | |

Set up the Android environment on Windows once per PowerShell window:

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\<version>"
```

## Project layout

```
src/
  core/      types.ts (data shapes) · backend.ts (the interface + picker) · mock.ts · server.ts
             cache.ts (calls the Rust core; does nothing in a plain browser)
  state/     app state and actions
  ui/        one component per screen or area (Inbox, Chat, Home, Settings, Profile, Sheets…)
  styles/    the visual system: true black, liquid glass, motion
src-tauri/
  src/lib.rs     Tauri commands: cache_save, cache_load, cache_search
  src/cache.rs   SQLite + FTS5 cache, with a unit test
  gen/android/   generated Android project
server/          social-core, the home server (Rust: axum, Matrix sync, SQLite); see server/README.md
docs/
  server-api.md  the contract social-core implements
  shots/         screenshots (live-*.png: the app on the local test server)
```

## Checks

```bash
npm run build                          # TypeScript + production bundle
cd src-tauri && cargo test             # Rust core tests
cd server && cargo test                # social-core tests
```

## Principles

- **People, not feeds.** Only conversations: no stories, reels or suggestions from the platforms.
- **Your server, your data.** Messages live on a machine you own; the app keeps only a cache.
- **Nothing goes out without you.** Sends, blocks and other outward actions are explicit taps. The
  AI only suggests (grey text in the message field) and never sends on its own.
- **Quiet by default.** Modes decide who can reach you, and emergencies always get through.
