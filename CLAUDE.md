# Quipu: notes for AI agents (Claude, Codex, others)

Read README.md first (architecture, commands), then docs/server-api.md if you touch data.

## Rules
- The UI reaches the outside world only through `src/core/backend.ts`. Never call `fetch` or
  Tauri `invoke` from components: use `getBackend()` or `src/core/cache.ts`.
- Changing a data shape means changing `src/core/types.ts`, `docs/server-api.md`,
  `src/core/server.ts` and `server/src/model.rs` together, and the mock too if the field is shown.
- `server/` is social-core. Its secrets live only in the git-ignored `server/.env`.
- Rust core: Tauri commands go in `src-tauri/src/lib.rs`, and each piece of logic gets its own
  module with a unit test. No network code in Rust unless a feature truly needs it; the backend
  layer reaches the server.
- Keep files under 400 lines, with one screen or area per file in `src/ui/`.
- No new dependencies without a reason written in the PR.
- The repo is public: no server addresses, tokens, Tailscale names or personal data in any file.
  Git ignores `.env.local`.
- Use a branch per change. Once the first release exists, never commit to `main` directly.

## Done means
`npm run build`, `cargo test` in `src-tauri` and `cargo test` in `server` pass. UI work also needs screenshots at 390, 768
and 1440 px wide, with a clean browser console.
