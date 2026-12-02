#!/usr/bin/env node
// Local dev only: prepares a bridgev2 bridge (WhatsApp, Instagram, Telegram, Discord or TikTok) for the local Matrix server in dev/compose.yml.
// Telegram also needs TG_API_ID and TG_API_HASH in server/.env (your own, from https://my.telegram.org/apps).
//   1. generates the bridge's default config in dev/<bridge>/ (git-ignored: it holds secrets)
//   2. points it at the local homeserver, SQLite, the owner as admin, the provisioning secret from .env
//   3. generates the appservice registration and registers it with continuwuity (admin room command)
// Run from server/:  node dev/bridge-setup.mjs [whatsapp|instagram|telegram|discord|tiktok]     then: docker compose ... up -d <bridge>

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Each bridge: its image (keep in step with compose.yml), its port, and the prefix of its keys in .env. */
export const BRIDGES = {
  whatsapp: { image: "dock.mau.dev/mautrix/whatsapp:v0.2611.0", port: 29318, env: "WA" },
  instagram: { image: "dock.mau.dev/mautrix/meta:ig-v0.2611.0", port: 29330, env: "IG" },
  telegram: { image: "dock.mau.dev/mautrix/telegram:v0.2611.0", port: 29317, env: "TG" },
  // mautrix's bridgev2 rewrite of the Discord bridge (branch megadiscord, not released yet), pinned by digest.
  discord: { image: "dock.mau.dev/mautrix/discord:megadiscord@sha256:c92b29e0be27a8a60a6b8530b4bc00cc89315471d1cad484f18611efa9083ccb", port: 29334, env: "DC" },
  // Community bridge (github.com/httpjamesm/matrix-tiktok) with Quipu's cookie-renewal patch, built locally (see
  // compose.yml). Its image runs the bare binary, so the two setup runs pass the flags the mautrix images' start script would.
  tiktok: { image: "quipu/matrix-tiktok:518931d", port: 29380, env: "TT",
    firstRun: ["-e", "-c", "/data/config.yaml"], secondRun: ["-g", "-c", "/data/config.yaml", "-r", "/data/registration.yaml"] },
};
const name = process.argv[2] ?? "whatsapp";
const bridge = BRIDGES[name];
if (!bridge) throw new Error(`unknown bridge ${name}; use one of ${Object.keys(BRIDGES).join(", ")}`);
const secretKey = `${bridge.env}_PROVISION_SECRET`, tokenKey = `${bridge.env}_HS_TOKEN`;

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(here, name);
const env = Object.fromEntries(readFileSync(join(here, "..", ".env"), "utf8").split(/\r?\n/)
  .map(l => l.split(" #")[0].trim()).filter(l => l && !l.startsWith("#") && l.includes("="))
  .map(l => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
for (const k of ["MATRIX_URL", "MATRIX_USER", "MATRIX_PASSWORD", secretKey]) {
  if (!env[k]) throw new Error(`${k} is missing in server/.env`);
}
const domain = env.MATRIX_USER.split(":")[1];
const runBridgeOnce = (args = []) => execFileSync("docker", ["run", "--rm", "-v", `${dataDir}:/data`, bridge.image, ...args],
  { stdio: "pipe", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });

/** Replaces `key: value` inside the top-level `section`, keeping indentation. Fails loudly if absent. */
function set(text, section, key, value) {
  const start = text.search(new RegExp(`^${section}:`, "m"));
  if (start < 0) throw new Error(`no section ${section}`);
  const from = text.indexOf("\n", start) + 1;
  const next = text.slice(from).search(/^[a-z_]+:/m);
  const end = next < 0 ? text.length : from + next;
  const body = text.slice(start, end);
  const re = new RegExp(`^(\\s+${key}:) .*$`, "m");
  if (!re.test(body)) throw new Error(`no ${section}.${key}`);
  return text.slice(0, start) + body.replace(re, `$1 ${value}`) + text.slice(end);
}

mkdirSync(dataDir, { recursive: true });
const configPath = join(dataDir, "config.yaml");
const regPath = join(dataDir, "registration.yaml");
if (!existsSync(configPath)) runBridgeOnce(bridge.firstRun);
let c = readFileSync(configPath, "utf8");
c = set(c, "homeserver", "address", "http://matrix:6167");
c = set(c, "homeserver", "domain", domain);
c = set(c, "appservice", "address", `http://${name}:${bridge.port}`);
c = set(c, "appservice", "hostname", "0.0.0.0");
c = set(c, "appservice", "port", String(bridge.port));
c = set(c, "database", "type", "sqlite3-fk-wal");
c = set(c, "database", "uri", `file:/data/mautrix-${name}.db?_txlock=immediate&_busy_timeout=30000`);
c = set(c, "provisioning", "shared_secret", env[secretKey]);
if (name === "whatsapp") {
  // Contacts by the name saved in the owner's phone first, not the name they gave themselves.
  c = c.replace(/displayname_template: .*/, `displayname_template: '{{or .FullName .BusinessName .PushName .Phone .RedactedPhone "Unknown user"}} (WA)'`);
  c = set(c, "network", "extev_polls", "true"); // real polls you can vote on, not a text fallback
}
if (name === "telegram") {
  // Telegram wants each app to bring its own API keys; the bridge won't start without them.
  if (!/^\d+$/.test(env.TG_API_ID ?? "") || !env.TG_API_HASH) {
    throw new Error("Set TG_API_ID and TG_API_HASH in server/.env first (your own, from https://my.telegram.org/apps)");
  }
  c = set(c, "network", "api_id", env.TG_API_ID);
  c = set(c, "network", "api_hash", env.TG_API_HASH);
}
c = set(c, "matrix", "message_status_events", "true"); // sent / delivered / failed ticks
c = set(c, "backfill", "enabled", "true"); // bring recent messages of existing chats after login
c = c.replace(/^(\s+)"example\.com": user\n(\s+)"@admin:example\.com": admin$/m,
  `$1"${domain}": user\n$2"${env.MATRIX_USER}": admin`);
if (!c.includes(`"${env.MATRIX_USER}": admin`)) throw new Error("could not set bridge permissions");
writeFileSync(configPath, c);
if (!existsSync(regPath)) runBridgeOnce(bridge.secondRun); // writes registration.yaml and the tokens into config.yaml
if (!existsSync(regPath)) throw new Error("the bridge did not write registration.yaml");
// The mautrix images copy the generated tokens into config.yaml; a bare binary (TikTok) leaves placeholders.
{
  const reg = readFileSync(regPath, "utf8");
  let cfg = readFileSync(configPath, "utf8");
  for (const key of ["as_token", "hs_token"]) {
    const value = new RegExp(`^${key}: (\\S+)$`, "m").exec(reg)?.[1];
    if (value && /^\s+\w+_token: "This value is generated/m.test(cfg)) cfg = set(cfg, "appservice", key, value);
  }
  writeFileSync(configPath, cfg);
}
// social-core hands read receipts to the bridge itself (continuwuity sends appservices no ephemeral events).
const hsToken = /^hs_token: (\S+)$/m.exec(readFileSync(regPath, "utf8"))?.[1];
const envPath = join(here, "..", ".env");
const envText = readFileSync(envPath, "utf8");
if (hsToken && !new RegExp(`^${tokenKey}=\S`, "m").test(envText)) {
  writeFileSync(envPath, envText.replace(new RegExp(`^${tokenKey}=.*$`, "m"), "").trimEnd() + `\n${tokenKey}=${hsToken}\n`);
}
console.log(`bridge config and registration ready in dev/${name}/`);

// Register the appservice in continuwuity's admin room. The owner is the server's first user, so an admin.
const base = env.MATRIX_URL.replace(/\/$/, "") + "/_matrix/client/v3";
const mx = async (method, path, body, token) => {
  const r = await fetch(base + path, { method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const owner = env.MATRIX_USER.slice(1).split(":")[0];
const login = await mx("POST", "/login", { type: "m.login.password", identifier: { type: "m.id.user", user: owner }, password: env.MATRIX_PASSWORD });
if (login.status !== 200) throw new Error(`owner login failed: ${login.status}`);
const token = login.json.access_token;
try {
  const room = (await mx("GET", `/directory/room/${encodeURIComponent(`#admins:${domain}`)}`, undefined, token)).json.room_id;
  if (!room) throw new Error("admin room #admins not found");
  const send = body => mx("PUT", `/rooms/${encodeURIComponent(room)}/send/m.room.message/q${Date.now()}${Math.random()}`, { msgtype: "m.text", body }, token);
  const yaml = readFileSync(regPath, "utf8").trim();
  const r = await send("!admin appservices register\n```\n" + yaml + "\n```");
  if (r.status !== 200) throw new Error(`register command failed: ${r.status}`);
  await new Promise(res => setTimeout(res, 1500));
  const msgs = (await mx("GET", `/rooms/${encodeURIComponent(room)}/messages?dir=b&limit=3`, undefined, token)).json.chunk ?? [];
  const reply = msgs.find(e => e.sender !== env.MATRIX_USER && e.type === "m.room.message");
  console.log("server says:", reply?.content?.body?.split("\n")[0] ?? "(no reply yet)");
} finally {
  await mx("POST", "/logout", {}, token);
}
