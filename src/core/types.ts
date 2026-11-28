/** Shared data shapes. The UI, the mock backend, the server backend and the Rust cache all use these. */

/** Messaging apps, bridged on the home server (mautrix bridges over Matrix).
 *  "mx" is a plain Matrix room with no bridge (for example the local test server). */
export type Platform = "wa" | "ig" | "dc" | "tt" | "tg" | "mx";

/** Who can reach you: everyone, do not disturb (urgent + emergencies), never disturb (emergencies only). */
export type Reach = "all" | "dnd" | "never";

/** Why a chat is flagged in the list. em = emergency rated by AI; urg = needs you; wait = AI says they wait;
 *  seen = they saw you read it, no reply; new = new sender; quiet = going quiet. */
export type Flag = "em" | "urg" | "wait" | "seen" | "new" | "quiet";

export interface Message {
  id: string;
  at: string;          // display time from the server ("08:30", "Wed", "Tomorrow 09:00")
  t: string;           // text
  me?: boolean;        // sent by the owner
  read?: boolean;      // for my messages: the other side read it
  sched?: boolean;     // scheduled, not sent yet
  pf?: Platform;       // which app it came through, when a person is on several
}

export interface Chat {
  id: string;
  name: string;
  photo?: string;      // avatar URL
  pf: Platform;        // main platform
  pfs?: Platform[];    // every platform this person is on
  prio: number;        // 0-5, owner-set
  label?: string;      // Family, Friends, Work
  time: string;
  unread: number;
  flag?: Flag;
  wait?: string;       // AI state text, e.g. "Waiting 2 h"
  seen?: string;       // "3 h"
  pinned?: boolean;
  muted?: boolean;
  typing?: boolean;
  streak?: number;
  dndPass?: boolean;   // may reach you in Do not disturb
  receipts?: "hold";   // read receipts held for this chat
  aiOff?: boolean;
  suggest?: string[];  // AI reply suggestions, shown as grey text in the field
  msgs: Message[];
}

export interface Modes {
  reach: Reach;
  until: string;       // "1 hour" | "Until 08:00" | "Until I turn it off"
  offline: boolean;    // appear offline everywhere
  softLanding: boolean;
}

/** A bridge on the home server. `unlinked`: it runs, but no account is connected yet (offer Connect). */
export interface Bridge { pf: Platform; up: boolean; since?: string; unlinked?: boolean }

/** One step of connecting an app: a QR code (SVG) to scan with the phone, or done. */
export interface LoginStep { id: string; done: boolean; qr?: string }

/** How far a block goes. hide = only in Quipu, the other side is never told. */
export type BlockScope = { kind: "hide" } | { kind: "platform"; pf: Platform } | { kind: "everywhere" };

/** Live events pushed by the server (WebSocket) or the mock. */
export type ServerEvent =
  | { type: "message"; chatId: string; message: Message }
  | { type: "typing"; chatId: string; typing: boolean }
  | { type: "read"; chatId: string; messageId: string }
  | { type: "bridge"; bridge: Bridge }
  | { type: "chat"; chat: Chat };
