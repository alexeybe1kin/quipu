/* Developer switches, kept on this device only. Regular users never see them: tapping the Quipu logo at the bottom of
   Settings 7 times turns developer mode on, and only then does Settings show the Developer group. */
const DEV = "quipu.dev";
const TEST_CHATS = "quipu.devChats";

function read(k: string): boolean {
  try { return localStorage.getItem(k) === "1"; } catch { return false; }
}
function write(k: string, on: boolean): void {
  try { if (on) localStorage.setItem(k, "1"); else localStorage.removeItem(k); } catch { /* private mode: not kept */ }
}

export const devMode = (): boolean => read(DEV);
export const setDevMode = (on: boolean): void => write(DEV, on);
/** Plain Matrix test chats (Maya and friends) are shown only with developer mode and this switch both on. */
export const showTestChats = (): boolean => read(DEV) && read(TEST_CHATS);
export const setShowTestChats = (on: boolean): void => write(TEST_CHATS, on);
