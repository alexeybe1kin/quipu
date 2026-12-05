/* Wide screens: the Home | AI | Feed switch at the top of the right pane, so the right pane has its own control
   (the bottom bar belongs to the left pane: Chats, Settings, Profile). */
import { goPane } from "../state/actions";
import { cx } from "../state/selectors";
import type { Pane } from "../state/store";
import { Icon } from "./Icons";

export function PaneSwitch({ pane }: { pane: Pane }) {
  const b = (p: Pane, icon: "home" | "ai" | "play", label: string) => (
    <button role="tab" aria-selected={pane === p} className={cx(pane === p && "on")} onClick={() => goPane(p)}>
      <Icon n={icon} c="s18" />{label}
    </button>
  );
  return <div className="pswitch seg glass" role="tablist" aria-label="Right side">{b("home", "home", "Home")}{b("ai", "ai", "AI")}{b("feed", "play", "Feed")}</div>;
}
