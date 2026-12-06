// Builds Quipu's Apple emoji: the lookup map (src/ui/emojiMap.json) and the 64 px sprite sheet as WebP
// (public/emoji/apple-64.webp), from an unpacked emoji-datasource-apple package.
//   npm pack emoji-datasource-apple@16.0.0 && tar -xzf emoji-datasource-apple-16.0.0.tgz
//   node scripts/build-emoji.mjs <path to package/>
// Map: key = code points in hex without FE0F, joined by "-"; value = sheet_x * 100 + sheet_y, stored as
// -(value + 1) when the character is text by default (©, ↔, ▶…) and only becomes an emoji when FE0F follows it.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const pkg = process.argv[2];
if (!pkg) { console.error("usage: node scripts/build-emoji.mjs <emoji-datasource-apple package dir>"); process.exit(1); }

const strip = u => u.split("-").map(h => parseInt(h, 16)).filter(c => c !== 0xfe0f).map(c => c.toString(16)).join("-");
const textDefault = u => /^[0-9A-F]+-FE0F$/i.test(u); // one character that needs FE0F to become an emoji

const map = {};
const add = (e, cell) => {
  for (const u of [e.unified, e.non_qualified].filter(Boolean)) {
    const k = strip(u);
    if (!(k in map)) map[k] = textDefault(e.unified) ? -cell - 1 : cell;
  }
};
for (const e of JSON.parse(readFileSync(join(pkg, "emoji.json"), "utf8"))) {
  if (!e.has_img_apple) continue;
  add(e, e.sheet_x * 100 + e.sheet_y);
  for (const v of Object.values(e.skin_variations || {})) if (v.has_img_apple) add(v, v.sheet_x * 100 + v.sheet_y);
}
writeFileSync("src/ui/emojiMap.json", JSON.stringify(map));

// The emoji picker's list (src/ui/emojiList.json): [[category, [[emoji, "words to search by"], …]], …] in the
// standard order, without skin-tone variants. Smileys and people are one category, as in the messenger apps.
const CATEGORIES = [["Smileys & People", ["Smileys & Emotion", "People & Body"]], ["Animals & Nature", ["Animals & Nature"]],
  ["Food & Drink", ["Food & Drink"]], ["Activity", ["Activities"]], ["Travel & Places", ["Travel & Places"]],
  ["Objects", ["Objects"]], ["Symbols", ["Symbols"]], ["Flags", ["Flags"]]];
const all = JSON.parse(readFileSync(join(pkg, "emoji.json"), "utf8")).filter(e => e.has_img_apple).sort((a, b) => a.sort_order - b.sort_order);
const char = e => String.fromCodePoint(...e.unified.split("-").map(h => parseInt(h, 16)));
const words = e => [...new Set([(e.name || "").toLowerCase(), ...e.short_names.map(n => n.replace(/[_-]/g, " "))].join(" ").split(/\s+/))].join(" ");
const list = CATEGORIES.map(([name, from]) => [name, from.flatMap(c => all.filter(e => e.category === c)).map(e => [char(e), words(e)])]);
writeFileSync("src/ui/emojiList.json", JSON.stringify(list));

mkdirSync("public/emoji", { recursive: true });
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", join(pkg, "img/apple/sheets/64.png"),
  "-c:v", "libwebp", "-quality", "85", "-compression_level", "4", "public/emoji/apple-64.webp"], { stdio: "inherit" });
console.log(`${Object.keys(map).length} emoji`);
