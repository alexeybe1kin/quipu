/* The owner's contacts from the apps' and the phone's address books, for New message, and the phone's own list: added
   when the owner asks, then kept up to date each time the app opens. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import { hasPhoneContacts, readPhoneContacts } from "../core/phoneContacts";
import type { SavedContact } from "../core/types";
import { openChat, putChat, toast } from "./actions";
import { reason } from "./groupActions";
import { getState } from "./store";

/** Set on the phone whose contacts were added. */
const KEY = "quipu.phoneContacts";
/** none: this device has no address book Quipu can read. */
interface State { list: SavedContact[]; phone: "none" | "off" | "on" }

const added = () => localStorage.getItem(KEY) === "1";
let state: State = { list: [], phone: !hasPhoneContacts() ? "none" : added() ? "on" : "off" };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach(l => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useContacts = (): State => useSyncExternalStore(subscribe, () => state);

/** Without an answer (an older server, no connection) the list just has the people you have chats with. */
export async function loadContacts(): Promise<void> {
  try { set({ list: await (await getBackend()).savedContacts() }); } catch { /* keeps the last list */ }
}

/** Reads the phone's contacts and sends them to the owner's server. */
export async function addPhone(): Promise<void> {
  try {
    const l = await readPhoneContacts(true);
    if (!l) { toast("Quipu can't see your contacts. Allow Contacts for Quipu in Android's settings"); return; }
    await (await getBackend()).setPhoneContacts(l);
    localStorage.setItem(KEY, "1");
    set({ phone: "on" });
    await loadContacts();
    toast(l.length === 1 ? "1 phone contact added" : `${l.length} phone contacts added`);
  } catch (e) { toast(reason(e, "Couldn't add your contacts. Try again")); }
}

/** Forgets the phone's contacts on the server. */
export async function dropPhone(): Promise<void> {
  try {
    await (await getBackend()).setPhoneContacts([]);
    localStorage.removeItem(KEY);
    set({ phone: "off" });
    await loadContacts();
    toast("Phone contacts removed from your server");
  } catch { toast("Couldn't reach your server. Try again"); }
}

/** New and renamed contacts since last time, quietly. */
export async function refreshPhone(): Promise<void> {
  if (state.phone !== "on") return;
  try {
    const l = await readPhoneContacts(false);
    if (l) await (await getBackend()).setPhoneContacts(l);
  } catch { /* next time */ }
}

let opening = false;
/** Opens the chat with a contact, made on their app when there is none yet. Nothing is sent. Someone only the phone
 *  knows is looked up on WhatsApp first. */
export async function talkTo(x: SavedContact): Promise<void> {
  if (opening) return;
  opening = true;
  const from = getState().sheet;
  toast(`Opening ${x.name}…`);
  try {
    const b = await getBackend();
    const user = x.user ?? (await b.findPerson(x.phone ?? "", "wa")).user;
    const chat = await b.startChat(user, user);
    putChat(chat);
    if (getState().sheet === from) openChat(chat.id); // still on the list
    toast(`Chat with ${x.name} is ready`);
  } catch (e) { toast(reason(e, `Couldn't open a chat with ${x.name}. Try again`)); }
  opening = false;
}
