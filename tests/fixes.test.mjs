/* Starred corrections. Run with `npm test` (Node 22.18 or newer reads the TypeScript file directly). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeFixes } from "../src/core/fixes.ts";

let n = 0;
const msg = (t, more = {}) => ({ id: `m${++n}`, at: "13:04", t, ...more });
/** What the chat shows for these texts from one person. */
const shown = (...texts) => mergeFixes(texts.map(t => (typeof t === "string" ? msg(t) : t))).map(m => m.t);
const merges = (typo, star, want) => assert.deepEqual(shown(typo, star), [want], `${typo} + ${star}`);
const stays = (...texts) => assert.deepEqual(shown(...texts), texts.map(t => t.t ?? t), JSON.stringify(texts));

test("puts the word into the message, in any language, star on either side", () => {
  merges("פשוט תחבק אותי ותגיד לה שאתה לא תתגייס לקרבי וזהו", "אותה*", "פשוט תחבק אותה ותגיד לה שאתה לא תתגייס לקרבי וזהו");
  merges("פשוט תחבק אותי ותגיד לה", "*אותה", "פשוט תחבק אותה ותגיד לה");
  merges("see you tomorow at the gym", "tomorrow*", "see you tomorrow at the gym");
  merges("they put there coats away", "their *", "they put their coats away");
  merges("я завтра приеду к тибе", "тебе*", "я завтра приеду к тебе");
  merges("i dont know", "don't*", "i don't know");
  merges("me to", "too*", "me too");
  merges("i like it alot", "a lot*", "i like it a lot");
  merges("training at 7:30", "8:30*", "training at 8:30");
});

test("keeps the case of the word it replaces", () => {
  merges("im over ther", "There*", "im over there");
  merges("Yuo are right", "you*", "You are right");
  merges("im in paris", "Paris*", "im in Paris");
});

test("leaves both messages when the word is not clear", () => {
  stays("tell him he should come", "her*");
  stays("i do know him", "not*");
  stays("now i can come", "not*");
  stays("from 7 to 9", "8*");
  stays("the cat and the bat", "rat*");
  stays("good morning", "tomorrow*");
  stays("see you there", "there*");
});

test("leaves stars that are not corrections", () => {
  stays("what a day", "*day*");
  stays("free entry", "f***");
  stays("i hate thsi", "this* 😂");
  stays("look at thsi", "this*?");
  stays("tehy left", "they left the house around five*");
});

test("only the same person's recent message", () => {
  stays(msg("hug em", { me: true }), msg("hug me*"));
  stays(msg("hug teh cat", { ts: 0.5 }), msg("the*", { ts: 11 * 60_000 }));
  stays(msg("hug teh cat", { who: "A" }), msg("the*", { who: "B" }));
  assert.deepEqual(shown("hug teh cat", msg("what?", { me: true }), "the*"), ["hug the cat", "what?"]);
  assert.deepEqual(shown("hug teh cat", "ok bye", "the*"), ["hug the cat", "ok bye"]);
});

test("does not lose reactions, quotes, or deleted and unsent messages", () => {
  stays("teh cat", msg("the*", { reacts: [{ k: "😂", n: 1 }] }));
  stays("teh cat", msg("the*", { id: "q" }), msg("lol", { me: true, reply: { id: "q", t: "the*" } }));
  stays(msg("teh cat", { deleted: true }), "the*");
  stays(msg("teh cat", { me: true }), msg("the*", { me: true, tick: "failed" }));
});

test("a correction sent as a reply goes to the message it answers", () => {
  const a = msg("teh cat");
  assert.deepEqual(shown(a, msg("teh dog"), msg("the*", { reply: { id: a.id, t: a.t } })), ["the cat", "teh dog"]);
});

test("two corrections keep one original, with every word marked in both texts", () => {
  const [m, ...rest] = mergeFixes([msg("teh cat is hapyy today"), msg("happy*"), msg("the*")]);
  assert.equal(rest.length, 0);
  assert.equal(m.t, "the cat is happy today");
  assert.deepEqual(m.was, ["teh cat is hapyy today"]);
  assert.deepEqual(m.fixes.map(f => [m.was[0].slice(...f.was), m.t.slice(...f.now)]), [["teh", "the"], ["hapyy", "happy"]]);
  const grown = mergeFixes([msg("me to and tomorow"), msg("too*"), msg("tomorrow*")])[0];
  assert.deepEqual(grown.fixes.map(f => [grown.was[0].slice(...f.was), grown.t.slice(...f.now)]), [["to", "too"], ["tomorow", "tomorrow"]]);
});

test("my ticks turn blue once the correction is read too", () => {
  const [m] = mergeFixes([msg("teh cat", { me: true, read: true }), msg("the*", { me: true, tick: "delivered" })]);
  assert.equal(!!m.read, false);
  assert.equal(m.tick, "delivered");
});

test("the list is left alone, and is the same object, when nothing is starred", () => {
  const list = [msg("hi"), msg("hello")];
  assert.equal(mergeFixes(list), list);
});
