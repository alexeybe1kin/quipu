/* Connecting a messenger account to the home server: QR login through the bridge, then a fresh bridge list. */
import { getBackend } from "../core/backend";
import type { LoginStep, Platform } from "../core/types";
import { setState } from "./store";

/** The server's own words when it gave some (for example "finish on your phone"), else a plain retry line. */
export function connectError(e: unknown): string {
  if (!(e instanceof Error) || e instanceof TypeError) return "Couldn't reach your server. Try again"; // network
  const m = e.message.match(/failed: \d+ (.+)$/);
  return m ? m[1].trim() || "Couldn't reach your server. Try again" : e.message;
}

export const startConnect = async (pf: Platform, flow?: string): Promise<LoginStep> => (await getBackend()).connectStart(pf, flow);
export const waitConnect = async (pf: Platform, id: string, step?: string): Promise<LoginStep> => (await getBackend()).connectWait(pf, id, step);
export const submitConnect = async (pf: Platform, s: LoginStep, values: Record<string, string>): Promise<LoginStep> =>
  (await getBackend()).connectSubmit(pf, s.id, s.step ?? "", s.kind ?? "input", values);
export const cancelConnect = async (pf: Platform, id: string): Promise<void> => {
  await (await getBackend()).connectCancel(pf, id).catch(() => { /* already gone */ });
};

export async function refreshBridges(): Promise<void> {
  const bridges = await (await getBackend()).bridges();
  setState({ bridges });
}
