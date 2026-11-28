/* Message info (right-click > Info): when a message was sent, delivered and read. Your messages: per person
   in groups. Their messages: when it reached your server, when you read it, and whether they know. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { MessageInfo } from "../core/types";
import type { ChatView } from "../state/store";
import { cx } from "../state/selectors";
import { PF } from "./Icons";

const DAY = 86_400_000;
const hm = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** "Today 14:02:31", "Yesterday 09:10:05", "26 Nov 2026 18:00:12". */
export function when(ms: number): string {
  const d = new Date(ms), today = new Date(); today.setHours(0, 0, 0, 0);
  const day = ms >= today.getTime() ? "Today" : ms >= today.getTime() - DAY ? "Yesterday" : date.format(d);
  return `${day} ${hm.format(d)}`;
}

const STATUS: Record<string, string> = { sent: "Sent", delivered: "Delivered", read: "Read", failed: "Not sent" };
const NOT_KEPT = "Yes (time not recorded)";

function Row({ t, v, dim }: { t: string; v: string; dim?: boolean }) {
  return <div className="irow"><span>{t}</span><span className={cx(dim && "dim")}>{v}</span></div>;
}

export function InfoSheet({ c, msgId }: { c: ChatView; msgId: string }) {
  const [info, setInfo] = useState<MessageInfo | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    getBackend().then(b => b.messageInfo(c.id, msgId)).then(i => { if (live) setInfo(i); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [c.id, msgId]);

  if (failed) return <><h3>Message info</h3><div className="cempty">Couldn't load the details. Try again</div></>;
  if (!info) return <><h3>Message info</h3><div className="cempty">Loading…</div></>;
  return (
    <>
      <h3>Message info</h3>
      <div className="minfo">{info.me ? <Mine c={c} i={info} /> : <Theirs c={c} i={info} />}</div>
    </>
  );
}

function Mine({ c, i }: { c: ChatView; i: MessageInfo }) {
  const people = i.people ?? [];
  const delivered = i.status === "delivered" || i.status === "read";
  return (
    <>
      <Row t="Sent" v={when(i.at)} />
      {i.status ? <Row t="Status" v={STATUS[i.status] ?? i.status} /> : null}
      {i.sent ? <Row t={`Reached ${PF[c.pf]?.name ?? "the app"}`} v={when(i.sent)} /> : null}
      {c.group ? (
        people.length ? people.map(p => (
          <div key={p.name} className="iperson">
            <span className="ip-av">{p.photo ? <img src={p.photo} alt="" /> : p.name[0]}</span>
            <span className="ip-n" dir="auto">{p.name}</span>
            <span className="ip-v">
              {p.read ? <span>Read {when(p.read)}</span> : null}
              {p.delivered ? <span className="dim">Delivered {when(p.delivered)}</span> : null}
            </span>
          </div>
        )) : <Row t="Read by" v="Nobody yet, or not recorded" dim />
      ) : (
        <>
          <Row t="Delivered" v={people[0]?.delivered ? when(people[0].delivered) : delivered ? NOT_KEPT : "Not yet"} dim={!people[0]?.delivered} />
          <Row t="Read" v={people[0]?.read ? when(people[0].read) : i.status === "read" ? NOT_KEPT : "Not yet"} dim={!people[0]?.read} />
        </>
      )}
      {!i.status ? <p className="inote">Sent from another device, so there is no delivery report here.</p> : null}
    </>
  );
}

function Theirs({ c, i }: { c: ChatView; i: MessageInfo }) {
  const read = !!i.seen || c.unread === 0;
  return (
    <>
      <Row t="Sent" v={when(i.at)} />
      <Row t="Reached your server" v={i.got ? when(i.got) : "Before Quipu kept this"} dim={!i.got} />
      <Row t="You read it" v={i.seen ? when(i.seen) : read ? NOT_KEPT : "Not yet"} dim={!i.seen} />
      <Row t="They know you read it" v={i.told ? "Yes" : i.seen ? "No (you peeked)" : read ? "Not recorded" : "No"} dim={!i.told} />
    </>
  );
}
