/* Settings > Server (page body): which server this device uses, changing it, and disconnecting. */
import { useState } from "react";
import { connState, forgetConn, pickBuiltIn, builtIn } from "../core/conn";
import { SRow } from "./SRow";
import { ServerForm } from "./ServerForm";

const reload = () => window.location.reload(); // the app starts again on the new server

export const serverLabel = (): string => {
  const s = connState();
  if (s.k !== "server") return "Sample data, no server";
  try { return new URL(s.conn.url).host; } catch { return s.conn.url; }
};

export function ServerPage() {
  const s = connState();
  const [edit, setEdit] = useState(false);
  if (edit) return <ServerForm url={s.k === "server" ? s.conn.url : ""} cta="Save and reconnect" onSaved={reload} />;
  return (
    <>
      <div className="grp">
        <SRow icon="link" t={serverLabel()} d={s.k !== "server" ? "Connect to your own Quipu server to see your chats" : s.own ? "Set on this device" : "Came with this copy of the app"} />
        <SRow icon="pencil" t={s.k === "server" ? "Change server" : "Connect to a server"} d="Its address and key" onClick={() => setEdit(true)} />
        {s.k === "server" && s.own && builtIn() ? <SRow icon="reply" t="Use the server this app came with" onClick={() => { pickBuiltIn(); reload(); }} /> : null}
        {s.k === "server" ? <SRow icon="ban" t="Disconnect this device" d="Forgets the address and key here. Your server and chats are not changed" cls="danger"
          onClick={() => { forgetConn(); reload(); }} /> : null}
      </div>
      <p className="emnote">The address and key are kept on this device only.</p>
    </>
  );
}
