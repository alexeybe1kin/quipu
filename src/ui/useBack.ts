/* The phone's Back closes what is open on top (the attach panel) before anything else: while it is open the page has
   one more step in its history, and Android's Back takes that step away. */
import { useEffect, useRef } from "react";

const MARK = "layer";
let leaving = 0;

/** `onBack` answers true to stay open (it only moved a step down). */
export function useBack(onBack: () => boolean): void {
  const act = useRef(onBack);
  act.current = onBack;
  useEffect(() => {
    const push = () => history.pushState({ quipu: MARK }, "");
    if (leaving) { window.clearTimeout(leaving); leaving = 0; } else push();
    const gone = () => { if (history.state?.quipu !== MARK && act.current()) push(); };
    window.addEventListener("popstate", gone);
    return () => {
      window.removeEventListener("popstate", gone);
      leaving = window.setTimeout(() => { leaving = 0; if (history.state?.quipu === MARK) history.back(); }, 0);
    };
  }, []);
}
