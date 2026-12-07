/* The attach button's menu: pick photos and videos, a document or audio from this device and send them into the chat
   (the system's own file picker opens; nothing is read until the owner picks), or start a poll. */
import { useRef } from "react";
import type { ChangeEvent } from "react";
import { sendFiles } from "../state/attachActions";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";
import type { IconName } from "./Icons";

interface Kind { k: string; label: string; icon: IconName; accept: string; color: string; capture?: boolean; phone?: boolean }

const KINDS: Kind[] = [
  { k: "doc", label: "Document", icon: "file", accept: "", color: "#7f66ff" },
  { k: "media", label: "Photos & videos", icon: "image", accept: "image/*,video/*", color: "#0a84ff" },
  { k: "camera", label: "Camera", icon: "camera", accept: "image/*", color: "#ff375f", capture: true, phone: true },
  { k: "audio", label: "Audio", icon: "audio", accept: "audio/*", color: "#ff9f0a" },
];

/** Apps whose chats cannot carry a poll sent from here. */
const NO_POLLS: string[] = ["ig", "tt"];

/** A phone or tablet: the Camera row opens the camera there (a computer would only open the same file picker). */
const touch = () => window.matchMedia("(pointer:coarse)").matches;

export function AttachMenu({ c, close, onPoll }: { c: ChatView; close: () => void; onPoll: () => void }) {
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const picked = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    close();
    void sendFiles(c, files);
  };
  return (
    <>
      <div className="popscrim" onClick={close} />
      <div className="attach" role="menu" aria-label="Attach">
        {KINDS.filter(k => !k.phone || touch()).map(k => (
          <button key={k.k} role="menuitem" onClick={() => inputs.current[k.k]?.click()}>
            <span style={{ color: k.color }}><Icon n={k.icon} c="s20" /></span>{k.label}
            <input ref={el => { inputs.current[k.k] = el; }} type="file" hidden multiple={!k.capture} accept={k.accept || undefined}
              {...(k.capture ? { capture: "environment" as const } : {})} onChange={picked} />
          </button>
        ))}
        {NO_POLLS.includes(c.cur || c.pf) ? null : <button role="menuitem" onClick={onPoll}><span style={{ color: "#ffd60a" }}><Icon n="poll" c="s20" /></span>Poll</button>}
      </div>
    </>
  );
}
