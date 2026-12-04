/* AI: its own screen for asking about your chats (a tab on phones, the right pane on wide screens when the AI tab is chosen). */
import { AskAI } from "./AskAI";
import { ModePill } from "./Banners";

export function AiScreen({ inPane }: { inPane: boolean }) {
  return (
    <div className="aiscr">
      {inPane ? null : <div className="aiscr-top"><header className="lt"><h1>AI</h1><ModePill /></header></div>}
      <AskAI />
    </div>
  );
}
