#!/usr/bin/env node
// Local test helper: plays "Maya", a person on the local Matrix server, so you can try social-core
// and the app without any real messenger. Reads server/.env. Never point it at a real homeserver.
//
//   node dev/maya.mjs setup          register the owner and Maya, Maya opens a chat with the owner
//                                    (first time on a new server: MATRIX_FIRST_TOKEN=<token from its log>)
//   node dev/maya.mjs say "text"     Maya sends a message
//   node dev/maya.mjs typing         Maya types for a few seconds
//   node dev/maya.mjs read           Maya reads the owner's latest message
//   node dev/maya.mjs last           print the latest messages in the chat (as Maya sees it)
//   node dev/maya.mjs poll Q A B ... Maya starts a poll (answers get ids a1, a2, ...)
//   node dev/maya.mjs vote ID a1     Maya votes on poll ID
//   node dev/maya.mjs edit ID text   Maya edits her message ID
//   node dev/maya.mjs delete ID      Maya deletes her message ID

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(readFileSync(join(here, "..", ".env"), "utf8").split(/\r?\n/)
  .map(l => l.split(" #")[0].trim()).filter(l => l && !l.startsWith("#") && l.includes("="))
  .map(l => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const base = env.MATRIX_URL.replace(/\/$/, "");
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(base)) throw new Error("maya.mjs only talks to a local test server");
const statePath = join(here, ".state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
const owner = env.MATRIX_USER.slice(1).split(":")[0];

async function mx(method, path, body, token) {
  const res = await fetch(`${base}/_matrix/client/v3${path}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

/** Registers a user with the server's registration token (user-interactive auth), or logs in if it exists. */
async function account(user, password, token = env.MATRIX_REGISTRATION_TOKEN) {
  let r = await mx("POST", "/register", { username: user, password, inhibit_login: false });
  if (r.status === 401 && r.json.session) {
    r = await mx("POST", "/register", { username: user, password,
      auth: { type: "m.login.registration_token", token, session: r.json.session } });
  }
  if (r.status === 200) return r.json.access_token;
  if (r.json.errcode !== "M_USER_IN_USE") throw new Error(`register ${user}: ${r.status} ${JSON.stringify(r.json)}`);
  const l = await mx("POST", "/login", { type: "m.login.password", identifier: { type: "m.id.user", user }, password });
  if (l.status !== 200) throw new Error(`login ${user}: ${l.status} ${l.json.errcode}`);
  return l.json.access_token;
}

async function setup() {
  // A new continuwuity server accepts its first account only with a one-time token it prints in its log.
  await account(owner, env.MATRIX_PASSWORD, process.env.MATRIX_FIRST_TOKEN || env.MATRIX_REGISTRATION_TOKEN);
  state.token = await account("maya", env.TEST_USER_PASSWORD);
  const me = (await mx("GET", "/account/whoami", undefined, state.token)).json.user_id;
  await mx("PUT", `/profile/${encodeURIComponent(me)}/displayname`, { displayname: "Maya" }, state.token);
  if (!state.room) {
    const r = await mx("POST", "/createRoom", { preset: "trusted_private_chat", is_direct: true, invite: [env.MATRIX_USER] }, state.token);
    if (r.status !== 200) throw new Error(`createRoom: ${r.status} ${JSON.stringify(r.json)}`);
    state.room = r.json.room_id;
  }
  save();
  console.log(`ready: Maya (${me}) has a chat with ${env.MATRIX_USER}`);
}

function need() { if (!state.token || !state.room) throw new Error("run: node dev/maya.mjs setup"); }

async function messages() {
  const r = await mx("GET", `/rooms/${encodeURIComponent(state.room)}/messages?dir=b&limit=10`, undefined, state.token);
  return (r.json.chunk ?? []).filter(e => e.type === "m.room.message");
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "setup") await setup();
else if (cmd === "say") {
  need();
  const r = await mx("PUT", `/rooms/${encodeURIComponent(state.room)}/send/m.room.message/m${Date.now()}`, { msgtype: "m.text", body: rest.join(" ") }, state.token);
  console.log(r.status === 200 ? `sent ${r.json.event_id}` : `failed ${r.status} ${JSON.stringify(r.json)}`);
} else if (cmd === "typing") {
  need();
  const me = (await mx("GET", "/account/whoami", undefined, state.token)).json.user_id;
  await mx("PUT", `/rooms/${encodeURIComponent(state.room)}/typing/${encodeURIComponent(me)}`, { typing: true, timeout: 5000 }, state.token);
  console.log("typing for 5 s");
} else if (cmd === "read") {
  need();
  const mine = (await messages()).find(e => e.sender === env.MATRIX_USER);
  if (!mine) console.log("no message from the owner yet");
  else {
    const r = await mx("POST", `/rooms/${encodeURIComponent(state.room)}/receipt/m.read/${encodeURIComponent(mine.event_id)}`, {}, state.token);
    console.log(r.status === 200 ? `read ${mine.event_id}` : `failed ${r.status}`);
  }
} else if (["poll", "vote", "edit", "delete"].includes(cmd)) {
  need();
  const T = "org.matrix.msc1767.text";
  const room = encodeURIComponent(state.room), txn = `m${Date.now()}`;
  const send = (type, content) => mx("PUT", `/rooms/${room}/send/${type}/${txn}`, content, state.token);
  const [id, ...words] = rest;
  const r = cmd === "poll"
    ? await send("org.matrix.msc3381.poll.start", { [T]: `${id}`, "org.matrix.msc3381.poll.start": {
        question: { [T]: id }, kind: "org.matrix.msc3381.poll.disclosed", max_selections: 1,
        answers: words.map((w, i) => ({ id: `a${i + 1}`, [T]: w })) } })
    : cmd === "vote"
    ? await send("org.matrix.msc3381.poll.response", { "m.relates_to": { rel_type: "m.reference", event_id: id },
        "org.matrix.msc3381.poll.response": { answers: words } })
    : cmd === "edit"
    ? await send("m.room.message", { msgtype: "m.text", body: `* ${words.join(" ")}`,
        "m.new_content": { msgtype: "m.text", body: words.join(" ") }, "m.relates_to": { rel_type: "m.replace", event_id: id } })
    : await mx("PUT", `/rooms/${room}/redact/${encodeURIComponent(id)}/${txn}`, {}, state.token);
  console.log(r.status === 200 ? `${cmd} ${r.json.event_id}` : `failed ${r.status} ${JSON.stringify(r.json)}`);
} else if (cmd === "last") {
  need();
  for (const e of (await messages()).reverse()) console.log(`${e.sender}: ${e.content.body}`);
} else {
  console.log("usage: node dev/maya.mjs setup | say <text> | typing | read | last | poll Q A B | vote ID a1 | edit ID text | delete ID");
  process.exit(1);
}
