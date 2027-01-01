/* One Settings page: a header (Back on phones and on sub-pages, the title) and the page body. Phones show it in place of
   the Settings list; wide screens show it in the right pane next to the list. */
import type { ReactNode } from "react";
import { closePage } from "../state/actions";
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import type { PageKind, PageState } from "../state/store";
import { AiSheet } from "./AiSheet";
import { Icon } from "./Icons";
import { KeysPage } from "./KeysPage";
import { LangPage } from "./LangPage";
import { ServerPage } from "./ServerPage";
import { ListSheet } from "./ListSheet";
import { LockSettings } from "./LockSettings";
import { SizePage } from "./SizePage";
import { SpeechPage } from "./SpeechPage";
import { EmergencyPage, FoldersPage, PriosPage, PrivacyPage } from "./PeoplePages";
import { ModesSheet } from "./Sheets";
import { StreakChatPage, StreakPage } from "./StreakPages";
import { AppsSheet } from "./SheetsMore";

export const PAGE_TITLE: Record<PageKind, string> = {
  apps: "Connected apps", modes: "Modes", ai: "AI", keys: "Keys", lock: "App lock", prios: "Priorities",
  folders: "Chat lists", list: "List", privacy: "Privacy", emergency: "Emergencies", streak: "Streaks", streakChat: "Streak", lang: "Translation", speech: "Speech", server: "Server", size: "Interface size",
};

function body(p: PageState): ReactNode {
  switch (p.k) {
    case "apps": return <AppsSheet />;
    case "modes": return <ModesSheet />;
    case "ai": return <AiSheet />;
    case "keys": return <KeysPage />;
    case "lock": return <LockSettings />;
    case "prios": return <PriosPage />;
    case "folders": return <FoldersPage />;
    case "list": return <ListSheet key={p.id ?? "new"} id={p.id} />;
    case "privacy": return <PrivacyPage />;
    case "emergency": return <EmergencyPage />;
    case "streak": return <StreakPage />;
    case "streakChat": return <StreakChatPage id={p.id} />;
    case "lang": return <LangPage />;
    case "speech": return <SpeechPage />;
    case "server": return <ServerPage />;
    case "size": return <SizePage />;
  }
}

export function SettingsPage({ wide }: { wide: boolean }) {
  const s = useStore();
  const { page, lists } = s;
  if (!page) return null;
  const title = page.k === "list" ? (page.id ? lists.find(l => l.id === page.id)?.name ?? "List" : "New list")
    : page.k === "streakChat" ? chatById(s, page.id)?.name ?? PAGE_TITLE.streakChat : PAGE_TITLE[page.k];
  return (
    <div className="spage" key={`${page.k}:${page.id ?? ""}`}>
      <header className="sph">
        {!wide || page.back
          ? <button className="sback press" onClick={closePage} aria-label="Back"><Icon n="back" /></button>
          : <span className="sp" />}
        <h2>{title}</h2><span className="sp" />
      </header>
      <div className="spage-body">{body(page)}</div>
    </div>
  );
}
