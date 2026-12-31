/* The phone's address book: the Android app reads it (src-tauri/src/contacts.rs) after the owner allows it. With sample
   data in a browser there is a made-up one; anywhere else there is none. */
import { currentConn } from "./conn";
import { inTauri, invoke } from "./native";

export interface PhoneContact { name: string; phone: string }

const onPhone = () => inTauri() && /Android/.test(navigator.userAgent);
const sample = () => !inTauri() && !currentConn();
export const hasPhoneContacts = (): boolean => onPhone() || sample();

/** Null when the owner didn't allow it. `ask`: Android may show its question. */
export async function readPhoneContacts(ask: boolean): Promise<PhoneContact[] | null> {
  if (!onPhone()) return sample() ? [{ name: "Grandma", phone: "+447700900201" }, { name: "Dentist", phone: "+447700900202" }] : null;
  const r = await invoke<{ allowed: boolean; contacts: PhoneContact[] }>("phone_contacts", { ask });
  return r?.allowed ? r.contacts : null;
}
