/* AI: its own screen for asking about your chats (full screen on phones, the right pane on wide screens). */
import { AskAI } from "./AskAI";
import { ModePill } from "./Banners";
import { BackToBase } from "./HeadNav";

export function AiScreen({ inPane }: { inPane: boolean }) {
  return (
    <div className="aiscr">
      {inPane ? null : <div className="aiscr-top"><header className="lt"><BackToBase /><h1>AI</h1><ModePill /></header></div>}
      <AskAI />
    </div>
  );
}
