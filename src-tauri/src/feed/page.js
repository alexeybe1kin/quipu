// Runs inside TikTok's and Instagram's own pages in Quipu's Feed tab (see src/feed.rs). It hides clutter, skips ads, and
// when the owner taps Quipu's "Save for…" (or presses S) reads the link of the video on screen; nothing else.
(() => {
  if (window.__quipuFeed) return;
  window.__quipuFeed = true;
  const TT = location.hostname.endsWith("tiktok.com");

  /* TikTok ads never reach the page: the feed's video lists (item_list answers) are read through this, and items
     marked as ads (ad_info) are dropped. Approach from "TikTok Desktop Ad Remover" by PixelBlob (MIT,
     greasyfork.org/scripts/488219). The skipper below stays as a backup for ads that come another way. */
  if (TT && !window.__quipuFetch) {
    const original = window.fetch.bind(window);
    window.__quipuFetch = original;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (!response.url.includes("item_list")) return response;
      const json = response.json.bind(response.clone());
      response.json = () => json().then(data => {
        if (!data || !Array.isArray(data.itemList)) return data;
        const ads = data.itemList.filter(item => item && item.ad_info).length;
        if (ads) setTimeout(() => note(ads === 1 ? "Removed an ad" : `Removed ${ads} ads`), 0);
        return { ...data, itemList: data.itemList.filter(item => !(item && item.ad_info)) };
      });
      return response;
    };
  }

  const CSS = TT ? `
    [class*="DivHeaderWrapper"], [class*="DivSideNavContainer"], [class*="DivSideNavPlaceholder"],
    [data-e2e="nav-live"], [data-e2e="top-login-button"], [class*="DivBottomContainer"],
    [class*="DivDownloadApp"], [class*="DivPromotion"], [class*="DivBanner"] { display: none !important; }
    [class*="DivBodyContainer"], [class*="DivMainContainer"] { padding-left: 0 !important; margin-left: 0 !important; }
    /* A phone's width: the menu at the left goes, and the videos fill the screen. */
    @media (max-width: 600px) {
      div:has(+ main[id^="main-content"]) { display: none !important; }
      main[id^="main-content"] { width: 100vw !important; min-width: 0 !important; }
      [data-e2e="anchoring-player-column"] { padding: 0 !important; }
    }
  ` : `
    div[role="banner"], a[href="/direct/inbox/"] { display: none !important; }
  `;

  /** The video in the middle of the screen and the feed item around it. */
  function activeItem() {
    const mid = innerHeight / 2;
    const v = [...document.querySelectorAll("video")].find(x => { const r = x.getBoundingClientRect(); return r.top < mid && r.bottom > mid; });
    return v ? { v, box: v.closest("article") || v.closest('[data-e2e="recommend-list-item-container"]') || v.parentElement } : null;
  }

  /** TikTok's number of the video in the middle of the screen, from the data its page keeps with each item. */
  function itemId() {
    const mid = innerHeight / 2;
    const item = [...document.querySelectorAll('[data-e2e="recommend-list-item-container"]')]
      .find(x => { const r = x.getBoundingClientRect(); return r.top < mid && r.bottom > mid; });
    let node = item && item[Object.keys(item).find(k => k.startsWith("__reactFiber$"))];
    for (let i = 0; node && i < 8; i++, node = node.return) {
      const id = node.memoizedProps && node.memoizedProps.id;
      if (/^\d{15,}$/.test(id)) return id;
    }
    return null;
  }

  /** The link of the video on screen, or null. */
  function currentLink() {
    if (!TT) {
      const m = location.pathname.match(/\/reels?\/([A-Za-z0-9_-]+)/);
      return m ? `https://www.instagram.com/reel/${m[1]}/` : null;
    }
    const own = location.pathname.match(/\/video\/(\d+)/);
    if (own) return `https://www.tiktok.com/@/video/${own[1]}`;
    const it = activeItem();
    const w = it && (it.box.querySelector('[id^="xgwrapper-"]') || it.v.closest('[id^="xgwrapper-"]'));
    const framed = w && w.id.split("-").pop();
    const id = framed && /^\d+$/.test(framed) ? framed : itemId();
    return id ? `https://www.tiktok.com/@/video/${id}` : null;
  }

  /** Save the video on screen: Quipu catches this address (it never loads) and opens "Save for…". */
  function save() {
    const link = currentLink();
    if (!link) { note("No video here"); return; }
    location.href = "https://save.quipu.invalid/?url=" + encodeURIComponent(link);
  }
  window.__quipuSave = save;
  /** The Android app asks for the link itself (FeedPlugin.kt). */
  window.__quipuLink = () => { const link = currentLink(); if (!link) note("No video here"); return link; };

  /* Ads: a video marked Sponsored / Ad (English, Hebrew or Russian), or with an ad's call-to-action button, is
     skipped as soon as it reaches the middle of the screen. */
  const AD_LABEL = /^(sponsored|ad|promoted|ממומן|פרסומת|реклама|спонсировано)$/i;
  const AD_BUTTON = /^(learn more|shop now|install now|book now|order now|apply now|get offer|למידע נוסף|לקנייה עכשיו|подробнее|купить)$/i;
  function isAd(box) {
    if (box.querySelector('[data-e2e*="ad-tag" i], [data-e2e*="sponsor" i], [data-e2e*="ad-label" i]')) return true;
    for (const el of box.querySelectorAll("span, div, p, a, button")) {
      if (el.children.length || !el.getClientRects().length) continue; // only what is on screen (menus stay hidden)
      const t = (el.textContent || "").trim();
      if (t.length < 25 && (AD_LABEL.test(t) || (el.closest("a, button") && AD_BUTTON.test(t)))) return true;
    }
    return false;
  }
  let skipped = null, skips = 0;
  function skipAds() {
    if (!TT) return;
    const it = activeItem();
    if (!it || !it.box || it.box === skipped || !isAd(it.box)) return;
    skipped = it.box;
    it.v.pause();
    const next = document.querySelector('[data-e2e="feed-navigation-next"]');
    if (next) next.click(); else dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    note(++skips === 1 ? "Skipped an ad" : `Skipped ${skips} ads`);
  }

  let noteTimer = 0;
  function note(text) {
    if (!document.body) return;
    let n = document.getElementById("quipu-note");
    if (!n) { n = document.createElement("div"); n.id = "quipu-note"; document.body.appendChild(n); }
    n.textContent = text;
    n.style.opacity = "1";
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { n.style.opacity = "0"; }, 1600);
  }

  function mount() {
    if (!document.documentElement || document.getElementById("quipu-css")) return;
    const st = document.createElement("style");
    st.id = "quipu-css";
    st.textContent = CSS + `
      #quipu-note { position: fixed; z-index: 2147483647; top: 14px; left: 50%; transform: translateX(-50%); padding: 8px 14px;
        border-radius: 16px; background: rgba(28,28,30,.86); color: #fff; font: 500 14px system-ui, sans-serif;
        pointer-events: none; opacity: 0; transition: opacity .3s; }`;
    document.documentElement.appendChild(st);
  }

  /* Instagram: one reel fills the pane. The reels list (the scroll box that holds the video) is laid over the whole
     page, each reel is as tall as the pane, and the bars at the top or side (logo, Log in, menu) are hidden. Pop-ups
     (comments, sign-in) are added later in the page, so they still show on top. */
  function edgeBar(x, y) {
    for (let e = document.elementFromPoint(x, y); e && e !== document.body; e = e.parentElement) {
      if (getComputedStyle(e).position !== "fixed") continue;
      const r = e.getBoundingClientRect();
      const bar = r.height <= 100 || (r.width <= 300 && r.height > innerHeight / 2);
      return bar && !e.querySelector("video") && !e.closest('[role="dialog"]') ? e : null;
    }
    return null;
  }
  function fitReels() {
    if (TT || !document.body) return;
    let list = document.querySelector("video");
    while (list && list !== document.body && !/y/.test(getComputedStyle(list).scrollSnapType)) list = list.parentElement;
    const snaps = !!list && list !== document.body;
    // The phone's page places its reels itself and leaves room for its bottom bar, so there that bar stays.
    const edges = [[innerWidth / 2, 4], [4, innerHeight / 2]];
    if (snaps) edges.push([innerWidth / 2, innerHeight - 4]);
    for (const [x, y] of edges) {
      const bar = edgeBar(x, y);
      if (bar) bar.style.setProperty("display", "none", "important");
    }
    if (!snaps) return;
    if (!list.dataset.quipuFit) {
      list.dataset.quipuFit = "1";
      list.style.cssText += ";position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;" +
        "margin:0!important;background:#000!important";
    }
    for (const reel of list.querySelectorAll(":scope > div > div, :scope > div")) {
      if (getComputedStyle(reel).scrollSnapAlign === "none" || reel.dataset.quipuFit) continue;
      reel.dataset.quipuFit = "1";
      reel.style.cssText += ";height:100vh!important;min-height:100vh!important;align-items:center!important;margin:0!important";
    }
  }
  let fitQueued = false;
  if (!TT) new MutationObserver(() => {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitReels(); });
  }).observe(document, { childList: true, subtree: true });

  addEventListener("keydown", e => {
    const t = e.target;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName));
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "s" || e.key === "S")) { e.preventDefault(); save(); }
  }, true);
  // This runs before the page has any elements; put the style in the moment the page's root appears, so the hidden
  // parts never show, even for a moment.
  if (document.documentElement) mount();
  else new MutationObserver((_, o) => { if (document.documentElement) { mount(); o.disconnect(); } })
    .observe(document, { childList: true });
  document.addEventListener("DOMContentLoaded", mount);
  setInterval(mount, 1500); // the sites rebuild their pages; put the style back if it was removed
  setInterval(skipAds, 700);
})();
