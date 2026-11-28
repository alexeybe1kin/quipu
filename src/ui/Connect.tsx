/* Link a messenger account: shows the QR the bridge gives, waits for the phone to scan it, then closes. */
import { useEffect, useRef, useState } from "react";
import { toast } from "../state/actions";
import { cancelConnect, connectError, refreshBridges, startConnect, waitConnect } from "../state/connect";
import type { Platform } from "../core/types";
import { PF } from "./Icons";

export function ConnectQr({ pf, onClose }: { pf: Platform; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });

  useEffect(() => {
    let live = true;
    let loginId: string | null = null;
    (async () => {
      try {
        let step = await startConnect(pf);
        loginId = step.id;
        while (live && !step.done) {
          if (step.qr) setQr(step.qr);
          step = await waitConnect(pf, step.id); // returns when scanned, or with the next QR
        }
        if (!live) return;
        loginId = null;
        await refreshBridges();
        toast(`${PF[pf].name} connected. Your chats arrive over the next minutes`);
        close.current();
      } catch (e) {
        if (live) setErr(connectError(e));
      }
    })();
    return () => { live = false; if (loginId) void cancelConnect(pf, loginId); };
  }, [pf, attempt]);

  const retry = () => { setErr(null); setQr(null); setAttempt(a => a + 1); };
  return (
    <div className="qrbox" role="group" aria-label={`Link ${PF[pf].name}`}>
      {err ? <p className="qrmsg">{err}</p>
        : qr ? <img className="qr" src={`data:image/svg+xml;utf8,${encodeURIComponent(qr)}`} width={240} height={240}
            alt={`QR code to link ${PF[pf].name}`} />
        : <p className="qrmsg">Getting a code from your server…</p>}
      <ol>
        <li>Open {PF[pf].name} on your phone</li>
        <li>Go to Settings, then Linked devices, then Link a device</li>
        <li>Point your phone at this code</li>
      </ol>
      <div className="qrrow">
        {err ? <button className="mini press" onClick={retry}>Try again</button> : null}
        <button className="mini press" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
