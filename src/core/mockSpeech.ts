/* Sample transcripts: the words come a few at a time, as from a server that is still listening. */
import type { Heard, ServerEvent } from "./types";

export const SAID: Record<string, string> = {
  en: "Hey, I finished the book last night and the ending surprised me. Can we talk about it on Thursday?",
  he: "היי, סיימתי את הספר אתמול בלילה והסוף הפתיע אותי. אפשר לדבר על זה ביום חמישי?",
  ru: "Привет, я вчера вечером дочитала книгу, и концовка меня удивила. Обсудим в четверг?",
};
const STEP_MS = 350;

export async function mockTranscript(emit: (e: ServerEvent) => void, chatId: string, messageId: string, as?: string): Promise<Heard> {
  const lang = as && SAID[as] ? as : "en";
  const words = SAID[lang].split(" ");
  for (let n = 3; n < words.length; n += 3) {
    await new Promise(r => setTimeout(r, STEP_MS));
    emit({ type: "transcript", chatId, messageId, text: words.slice(0, n).join(" "), lang, done: false });
  }
  await new Promise(r => setTimeout(r, STEP_MS));
  return { text: SAID[lang], lang };
}
