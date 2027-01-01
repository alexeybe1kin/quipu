/* Phones: the bottom bar holds Home and Chats (and Feed in the Android app). AI and Settings are buttons at the top of both (your photo opens
   your profile), and each of those screens has Back to where you came from. Wide screens have their own places for them. */
import { goBase, goTab } from "../state/actions";
import { MyPhoto } from "./Avatar";
import { Icon } from "./Icons";
import { useWide } from "./hooks";

/** Your photo at the left of a page header: opens your profile. */
export const MeButton = () => <button className="me press" onClick={() => goTab("profile")} aria-label="Your profile"><MyPhoto /></button>;

/** The AI and Settings buttons in the header of Home and Chats. */
export function HeadNav() {
  if (useWide()) return null;
  return (
    <>
      <button className="gc glass press" onClick={() => goTab("ai")} aria-label="AI"><Icon n="ai" /></button>
      <button className="gc glass press" onClick={() => goTab("settings")} aria-label="Settings"><Icon n="gear" /></button>
    </>
  );
}

/** Back to Home or Chats, from AI, Settings and your profile. On wide screens only its space is left. */
export function BackToBase() {
  if (useWide()) return <span className="sp" />;
  return <button className="gc glass press" onClick={goBase} aria-label="Back"><Icon n="back" /></button>;
}
