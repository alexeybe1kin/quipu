import type { Backend, FileOpts, VoiceOpts } from "./backend";
import { showTestChats } from "./devMode";
import type { ChatAbout, LookupState, DateNote, TypingPlan, SpeechConfig, Dictated, Heard, SavedSticker, StickerSearch, StickerTagStatus, BlockScope, Bridge, Chat, ChatListDef, Clip, Contact, MessageInfo, ContactCandidate, SavedContact, LoginStep, AppMe, AiChange, AiConfig, Gif, Me, Message, Modes, Platform, ServerEvent, ScamCheck, GuardResult, NewPerson, MatchAsk, RecapState, Saved, MatchSide, CheckState, KeyInfo, EmergencyEntry, StreakState } from "./types";

/**
 * Backend that talks to social-core, the Quipu server on the home machine (Raspberry Pi).
 * social-core sits in front of a Matrix homeserver and the mautrix bridges; the app never talks
 * to Matrix or the bridges directly. Wire format: docs/server-api.md.
 *   REST  {base}/v1/...      JSON, `Authorization: Bearer <device token>`
 *   WS    {base}/v1/events   one JSON ServerEvent per message, token in the first frame
 */
export function serverBackend(base: string, token?: string): Backend {
  const root = base.replace(/\/$/, "");

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${root}/v1${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status} ${await res.text().catch(() => "")}`);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }
  const id = encodeURIComponent;

  /* The server sends media and avatars as paths ("/v1/media/..."); they live on the server, not on the app's origin. */
  const abs = (u?: string) => (u && u.startsWith("/") ? root + u : u);
  const fixContact = (c: Contact): Contact => ({ ...c, photo: abs(c.photo), photoFull: abs(c.photoFull),
    accounts: c.accounts.map(a => ({ ...a, photo: abs(a.photo), photoFull: abs(a.photoFull) })),
    photos: c.photos?.map(p => ({ ...p, photo: abs(p.photo) ?? "", photoFull: abs(p.photoFull) ?? "" })) });
  /* Plain Matrix rooms ("mx") hold only test people; they stay out of the app unless Settings > Developer shows them. */
  const hidden = new Set<string>();
  const keep = (c: Chat): boolean => {
    if (c.pf === "mx" && !showTestChats()) { hidden.add(c.id); return false; }
    hidden.delete(c.id);
    return true;
  };
  const visible = (cs: Chat[]) => cs.filter(keep).map(fixChat);
  /** Live events about hidden test chats are dropped. */
  const shown = (e: ServerEvent): boolean =>
    e.type === "chat" ? keep(e.chat) : e.type === "message" || e.type === "typing" || e.type === "read" || e.type === "transcript" ? !hidden.has(e.chatId) : true;
  const fixMsg = (m: Message): Message => ({
    ...m,
    ...(m.face ? { face: abs(m.face) } : {}),
    ...(m.tags ? { tags: m.tags.map(g => ({ ...g, photo: abs(g.photo) })) } : {}),
    ...(m.media ? { media: { ...m.media, src: abs(m.media.src) ?? "", thumb: abs(m.media.thumb) } } : {}),
    ...(m.preview ? { preview: { ...m.preview, img: abs(m.preview.img) } } : {}),
  });
  const fixStickers = (l: SavedSticker[]): SavedSticker[] => l.map(x => ({ ...x, src: abs(x.src) ?? x.src }));
  const fixChat = (c: Chat): Chat => ({ ...c, photo: abs(c.photo), msgs: c.msgs.map(fixMsg) });
  const fixMe = (m: Me): Me => ({ ...m, photo: abs(m.photo) });
  const fixSide = (x: MatchSide): MatchSide => ({ ...x, photo: abs(x.photo ?? undefined) ?? null });
  const fixStreak = (s: StreakState): StreakState => ({ ...s, chats: s.chats.map(c => ({ ...c, photo: abs(c.photo ?? undefined) ?? null })) });
  const fixEvent = (e: ServerEvent): ServerEvent =>
    e.type === "message" ? { ...e, message: fixMsg(e.message) } : e.type === "chat" ? { ...e, chat: fixChat(e.chat) }
      : e.type === "me" ? { ...e, me: fixMe(e.me) } : e;
  async function sendPhoto<T>(method: string, path: string, photo: Blob): Promise<T> {
    const res = await fetch(`${root}/v1${path}`, {
      method, body: photo,
      headers: { "Content-Type": photo.type || "image/jpeg", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error(await res.text().catch(() => "") || `${method} ${path} failed: ${res.status}`);
    return (await res.json()) as T;
  }

  async function postFile(chatId: string, file: Blob, o: FileOpts): Promise<Message> {
    const q = new URLSearchParams({ name: o.name, ...(o.text ? { text: o.text } : {}), ...(o.w && o.h ? { w: String(o.w), h: String(o.h) } : {}), ...(o.pf ? { pf: o.pf } : {}), ...(o.replyTo ? { replyTo: o.replyTo } : {}) });
    const res = await fetch(`${root}/v1/chats/${id(chatId)}/file?${q}`, {
      method: "POST", body: file,
      headers: { "Content-Type": file.type || "application/octet-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error(await res.text().catch(() => "") || `POST /file failed: ${res.status}`);
    return fixMsg((await res.json()) as Message);
  }

  async function postVoice(chatId: string, audio: Blob, o: VoiceOpts): Promise<Message> {
    const q = new URLSearchParams({ wave: o.wave.map(v => Math.round(v * 100)).join(","), ...(o.pf ? { pf: o.pf } : {}), ...(o.replyTo ? { replyTo: o.replyTo } : {}) });
    const res = await fetch(`${root}/v1/chats/${id(chatId)}/voice?${q}`, {
      method: "POST", body: audio,
      headers: { "Content-Type": audio.type || "audio/webm", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) {
      const why = await res.text().catch(() => "");
      throw new Error(`POST /voice failed: ${res.status} ${why || (res.status === 404 ? "Your Quipu server needs an update to send voice messages" : "")}`);
    }
    return fixMsg((await res.json()) as Message);
  }

  async function postAudio(audio: Blob, lang?: string): Promise<Dictated> {
    const res = await fetch(`${root}/v1/speech/dictate${lang ? `?lang=${lang}` : ""}`, {
      method: "POST", body: audio,
      headers: { "Content-Type": audio.type || "audio/webm", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error(await res.text().catch(() => "") || `POST /speech/dictate failed: ${res.status}`);
    return (await res.json()) as Dictated;
  }

  return {
    speechConfig: () => call<SpeechConfig>("GET", "/speech/config"),
    setSpeechConfig: p => call<SpeechConfig>("PUT", "/speech/config", p),
    dictate: postAudio,
    transcript: (chatId, msgId, as) => call<Heard>("POST", `/chats/${id(chatId)}/messages/${id(msgId)}/transcript${as ? `?as=${as}` : ""}`),
    listChats: () => call<Chat[]>("GET", "/chats").then(visible),
    getChat: chatId => call<Chat>("GET", `/chats/${id(chatId)}`).then(fixChat),
    send: (chatId, text, pf: Platform, replyTo?: string) =>
      call<Message>("POST", `/chats/${id(chatId)}/messages`, { text, pf, ...(replyTo ? { replyTo } : {}) }).then(fixMsg),
    react: (chatId, messageId, key) => call<void>("POST", `/chats/${id(chatId)}/messages/${id(messageId)}/react`, { key }),
    vote: (chatId, messageId, answers) => call<void>("POST", `/chats/${id(chatId)}/messages/${id(messageId)}/vote`, { answers }),
    dmWith: user => call<{ chat: string }>("GET", `/people/${id(user)}/dm`).then(r => r.chat, () => null),
    contact: user => call<Contact>("GET", `/people/${id(user)}`).then(fixContact),
    setContact: (user, patch) => call<Contact>("PATCH", `/people/${id(user)}`, patch).then(fixContact),
    addPersonPhoto: (user, photo) => sendPhoto<Contact>("POST", `/people/${id(user)}/photos`, photo).then(fixContact),
    setMainPhoto: (user, photoId) => call<Contact>("PUT", `/people/${id(user)}/photos/main`, { id: photoId }).then(fixContact),
    removePersonPhoto: (user, photoId) => call<Contact>("DELETE", `/people/${id(user)}/photos/${photoId}`).then(fixContact),
    setAccountMute: (user, account, muted) => call<Contact>("PATCH", `/people/${id(user)}/accounts/${id(account)}`, { muted }).then(fixContact),
    savedContacts: () => call<SavedContact[]>("GET", "/contacts").then(l => l.map(x => ({ ...x, photo: abs(x.photo) }))),
    setPhoneContacts: contacts => call<void>("PUT", "/contacts/phone", { contacts }),
    linkCandidates: user => call<ContactCandidate[]>("GET", `/people/${id(user)}/candidates`).then(l => l.map(x => ({ ...x, photo: abs(x.photo) }))),
    findPerson: (q, pf) => call<ContactCandidate>("POST", "/people/find", { q, pf }).then(x => ({ ...x, photo: abs(x.photo) })),
    startChat: (user, other) => call<Chat>("POST", `/people/${id(user)}/chat`, { other }).then(fixChat),
    link: (user, other) => call<Contact>("POST", `/people/${id(user)}/link`, { other }).then(fixContact),
    unlink: account => call<void>("POST", `/people/${id(account)}/unlink`),
    schedule: (chatId, text, at, typing, delay) => call<Message>("POST", `/chats/${id(chatId)}/scheduled`, { text, at, ...(typing ? { typing } : {}), ...(delay ? { delay } : {}) }),
    typing: (chatId, on) => call<void>("POST", `/chats/${id(chatId)}/typing`, { on }),
    showTyping: (chatId, ask) => call<{ until: number | null }>("POST", `/chats/${id(chatId)}/typing/show`, ask).then(r => r.until),
    suggestTyping: text => call<TypingPlan>("POST", "/typing/suggest", { text }),
    typingShow: chatId => call<{ until: number | null }>("GET", `/chats/${id(chatId)}/typing/show`).then(r => r.until),
    stopTyping: chatId => call<{ until: number | null }>("DELETE", `/chats/${id(chatId)}/typing/show`).then(() => undefined),
    unschedule: (chatId, msgId) => call<void>("DELETE", `/chats/${id(chatId)}/scheduled/${id(msgId)}`),
    markRead: (chatId, sendReceipt) => call<void>("POST", `/chats/${id(chatId)}/read`, { receipt: sendReceipt }),
    setMuted: (chatId, muted) => call<void>("PATCH", `/chats/${id(chatId)}`, { muted }),
    setArchived: (chatId, archived) => call<void>("PATCH", `/chats/${id(chatId)}`, { archived }),
    setPriority: (chatId, prio) => call<void>("PATCH", `/chats/${id(chatId)}`, { prio }),
    setChatFlags: (chatId, flags) => call<void>("PATCH", `/chats/${id(chatId)}`, flags),
    emergencies: () => call<EmergencyEntry[]>("GET", "/emergencies"),
    handleEmergency: chatId => call<void>("POST", `/chats/${id(chatId)}/handled`),
    lists: () => call<ChatListDef[]>("GET", "/lists"),
    createList: (name, chats) => call<ChatListDef[]>("POST", "/lists", { name, chats }),
    updateList: (listId, patch) => call<ChatListDef[]>("PATCH", `/lists/${id(listId)}`, patch),
    deleteList: listId => call<ChatListDef[]>("DELETE", `/lists/${id(listId)}`),
    me: () => call<Me>("GET", "/me").then(fixMe),
    setMyPhoto: photo => sendPhoto<Me>("PUT", "/me/photo", photo).then(fixMe),
    removeMyPhoto: () => call<Me>("DELETE", "/me/photo").then(fixMe),
    editMe: patch => call<Me>("PATCH", "/me", patch).then(fixMe),
    myApps: () => call<AppMe[]>("GET", "/me/apps").then(l => l.map(a => ({ ...a, photo: abs(a.photo) }))),
    copyMe: pf => call<Me>("POST", "/me/copy", { pf }).then(fixMe),
    askAi: (question, history, skip) => call<{ id: string }>("POST", "/ai/ask",
      { question, skip, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, history: history.filter(t => !t.error && t.content).map(t => ({ role: t.role, content: t.content })) }).then(r => r.id),
    aiConfig: () => call<AiConfig>("GET", "/ai/config"),
    setAiConfig: (change: AiChange) => call<AiConfig>("PUT", "/ai/config", change),
    keys: () => call<KeyInfo[]>("GET", "/keys"),
    setKeys: (change: Record<string, string>) => call<KeyInfo[]>("PUT", "/keys", change),
    aiModels: () => call<string[]>("GET", "/ai/models"),
    createGroup: (pf, name, chats) => call<{ id: string }>("POST", "/groups", { pf, name, chats }).then(r => r.id),
    searchGifs: (q, stickers, offset) => call<Gif[]>("GET", `/gifs?${new URLSearchParams({ q, stickers: String(stickers), offset: String(offset) })}`),
    gifFavorites: () => call<Gif[]>("GET", "/gifs/favorites"),
    addGifFavorite: g => call<Gif[]>("POST", "/gifs/favorites", g),
    removeGifFavorite: gif => call<Gif[]>("DELETE", `/gifs/favorites/${id(gif)}`),
    chatAbout: chatId => call<ChatAbout>("GET", `/chats/${id(chatId)}/about`),
    setChatAbout: (chatId, text) => call<ChatAbout>("PUT", `/chats/${id(chatId)}/about`, { text }),
    writeChatAbout: chatId => call<ChatAbout>("POST", `/chats/${id(chatId)}/about`),
    chatTags: () => call<Record<string, string[]>>("GET", "/chat-tags"),
    setChatTags: (chatId, tags) => call<string[]>("PUT", `/chat-tags/${id(chatId)}`, { tags }),
    translate: (text, to) => call<{ text: string; from: string }>("POST", "/translate", { text, to }),
    stickerTags: () => call<StickerTagStatus>("GET", "/stickers/tags"),
    startStickerTags: () => call<StickerTagStatus>("POST", "/stickers/tags"),
    stopStickerTags: () => call<StickerTagStatus>("DELETE", "/stickers/tags"),
    searchMyStickers: q => call<StickerSearch>("GET", `/stickers/search?${new URLSearchParams({ q })}`).then(r => ({ ...r, stickers: fixStickers(r.stickers) })),
    seenStickers: () => call<SavedSticker[]>("GET", "/stickers/seen").then(fixStickers),
    sendSeenSticker: (chatId, msgId, pf, replyTo) => call<Message>("POST", `/chats/${id(chatId)}/sticker`, { msg: msgId, pf, replyTo }).then(fixMsg),
    savedStickers: () => call<SavedSticker[]>("GET", "/stickers").then(fixStickers),
    saveSticker: msgId => call<SavedSticker[]>("POST", "/stickers", { msg: msgId }).then(fixStickers),
    removeSavedSticker: sid => call<SavedSticker[]>("DELETE", `/stickers/${id(sid)}`).then(fixStickers),
    sendSavedSticker: (chatId, sid, pf, replyTo) => call<Message>("POST", `/chats/${id(chatId)}/sticker`, { id: sid, pf, replyTo }).then(fixMsg),
    forward: (chatId, msgId, pf) => call<Message>("POST", `/chats/${id(chatId)}/forward`, { msg: msgId, ...(pf ? { pf } : {}) }).then(fixMsg),
    sendFile: postFile,
    sendVoice: postVoice,
    sendPoll: (chatId, q, opts, multi, pf) => call<Message>("POST", `/chats/${id(chatId)}/poll`, { q, opts, multi, ...(pf ? { pf } : {}) }).then(fixMsg),
    sendGif: (chatId, gif, title, replyTo) => call<Message>("POST", `/chats/${id(chatId)}/gif`, { id: gif, title, replyTo }).then(fixMsg),
    block: (chatId, scope: BlockScope) => call<void>("POST", `/chats/${id(chatId)}/block`, scope),
    unblock: (chatId, pf) => call<void>("POST", `/chats/${id(chatId)}/unblock`, pf ? { pf } : {}),
    getModes: () => call<Modes>("GET", "/modes"),
    setModes: modes => call<Modes>("PATCH", "/modes", modes),
    bridges: () => call<Bridge[]>("GET", "/bridges"),
    connectStart: (pf, flow) => call<LoginStep>("POST", `/bridges/${pf}/login`, flow ? { flow } : {}),
    connectWait: (pf, loginId, step) => call<LoginStep>("POST", `/bridges/${pf}/login/${id(loginId)}/wait`, step ? { step } : {}),
    messageInfo: (chatId, messageId) => call<MessageInfo>("GET", `/chats/${id(chatId)}/messages/${id(messageId)}/info`)
      .then(i => ({ ...i, people: i.people?.map(p => ({ ...p, photo: abs(p.photo) })) })),
    callLink: (chatId, messageId) => call<{ url: string }>("GET", `/chats/${id(chatId)}/messages/${id(messageId)}/call-link`).then(r => r.url),
    lookup: chatId => call<LookupState>("GET", `/chats/${id(chatId)}/lookup`),
    runLookup: (chatId, handle) => call<LookupState>("POST", `/chats/${id(chatId)}/lookup`, handle ? { handle } : {}),
    linkAccount: (chatId, url) => call<LookupState>("POST", `/chats/${id(chatId)}/lookup/links`, { url }),
    unlinkAccount: (chatId, url) => call<LookupState>("DELETE", `/chats/${id(chatId)}/lookup/links`, { url }),
    scamCheck: chatId => call<CheckState>("GET", `/chats/${id(chatId)}/check`),
    runScamCheck: chatId => call<ScamCheck>("POST", `/chats/${id(chatId)}/check`),
    guard: (chatId, text) => call<GuardResult>("POST", `/chats/${id(chatId)}/guard`, { text }),
    newPeople: () => call<NewPerson[]>("GET", "/checks/new").then(l => l.filter(p => !hidden.has(p.chat))),
    recap: () => call<RecapState>("GET", "/recap"),
    refreshRecap: () => call<RecapState>("POST", "/recap"),
    closeHome: (key, until) => call<Record<string, number>>("PUT", "/home/closed", { key, until }),
    saved: () => call<Saved[]>("GET", "/saved"),
    saveFor: (chatId, url) => call<Saved[]>("POST", "/saved", { chat: chatId, url }),
    removeSaved: id => call<Saved[]>("DELETE", `/saved/${id}`),
    dates: () => call<DateNote[]>("GET", "/dates"),
    removeDate: dateId => call<void>("DELETE", `/dates/${dateId}`),
    matches: () => call<MatchAsk[]>("GET", "/matches")
      .then(l => l.filter(m => !hidden.has(m.a.chat) && !hidden.has(m.b.chat)).map(m => ({ ...m, a: fixSide(m.a), b: fixSide(m.b) }))),
    answerMatch: (matchId, same) => call<void>("POST", `/matches/${matchId}`, { same }),
    streak: () => call<StreakState>("GET", "/streak").then(fixStreak),
    setStreak: patch => call<StreakState>("PUT", "/streak", patch).then(fixStreak),
    setChatStreak: (chatId, change) => call<StreakState>("PUT", `/streak/chats/${id(chatId)}`, change).then(fixStreak),
    pushKey: () => call<{ key: string }>("GET", "/push/key").then(r => r.key),
    pushSubscribe: subscription => call<void>("POST", "/push/subscribe", { subscription }),
    pushUnsubscribe: endpoint => call<void>("POST", "/push/unsubscribe", { endpoint }),
    clip: url => call<Clip>("POST", "/clips", { url }).then(c => ({ ...c, video: abs(c.video) ?? "" })),
    connectSubmit: (pf, loginId, step, kind, values) =>
      call<LoginStep>("POST", `/bridges/${pf}/login/${id(loginId)}/submit`, { step, kind, values }),
    connectCancel: (pf, loginId) => call<void>("POST", `/bridges/${pf}/login/${id(loginId)}/cancel`),
    subscribe(onEvent: (e: ServerEvent) => void) {
      let ws: WebSocket | null = null;
      let stopped = false;
      let delay = 1000;
      let connected = false;
      /* Events sent while the socket was down are lost, so after a reconnect reload every chat. */
      const catchUp = () => call<Chat[]>("GET", "/chats").then(visible)
        .then(chats => { if (!stopped) chats.forEach(chat => onEvent({ type: "chat", chat })); })
        .catch(() => { /* the next reconnect tries again */ });
      const open = () => {
        ws = new WebSocket(`${root.replace(/^http/, "ws")}/v1/events`);
        ws.onopen = () => {
          delay = 1000;
          if (token) ws?.send(JSON.stringify({ type: "auth", token }));
          if (connected) void catchUp();
          connected = true;
        };
        ws.onmessage = m => {
          let e: ServerEvent;
          try { e = JSON.parse(String(m.data)) as ServerEvent; } catch { return; /* ignore malformed frame */ }
          if (shown(e)) onEvent(fixEvent(e));
        };
        ws.onclose = () => { if (!stopped) setTimeout(open, (delay = Math.min(delay * 2, 30000))); };
      };
      open();
      return () => { stopped = true; ws?.close(); };
    },
  };
}
