/* Quipu's service worker: shows pushes from social-core when no Quipu window is on screen (an open,
   visible window shows its own notifications), and opens the chat when one is tapped. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (d.chatId && !d.em && wins.some(w => w.visibilityState === "visible")) return; // the open app shows it (emergencies always show)
    await self.registration.showNotification(d.title || "Quipu", {
      body: d.body || "", tag: d.chatId || "quipu", renotify: !!d.chatId,
      icon: "/quipu-128.png", badge: "/quipu-badge.png", data: { chatId: d.chatId || null },
      requireInteraction: !!d.em, vibrate: d.em ? [300, 150, 300, 150, 300] : undefined,
    });
  })());
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const chatId = e.notification.data && e.notification.data.chatId;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const w = wins[0];
    if (w) { await w.focus(); if (chatId) w.postMessage({ type: "open", chatId }); return; }
    await self.clients.openWindow(chatId ? `/#chat=${encodeURIComponent(chatId)}` : "/");
  })());
});
