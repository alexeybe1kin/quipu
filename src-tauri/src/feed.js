// Runs inside TikTok's and Instagram's own pages in Quipu's Feed tab (see feed.rs). It only hides clutter and adds
// a "Save for…" button; it reads nothing but the link of the video on screen, and only when the owner taps Save.
(() => {
  if (window.__quipuFeed) return;
  window.__quipuFeed = true;
  const TT = location.hostname.endsWith("tiktok.com");

  const CSS = TT ? `
    [class*="DivHeaderWrapper"], [class*="DivSideNavContainer"], [class*="DivSideNavPlaceholder"],
    [data-e2e="nav-live"], [data-e2e="top-login-button"], [class*="DivBottomContainer"],
    [class*="DivDownloadApp"], [class*="DivPromotion"], [class*="DivBanner"] { display: none !important; }
    [class*="DivBodyContainer"], [class*="DivMainContainer"] { padding-left: 0 !important; margin-left: 0 !important; }
  ` : `
    div[role="banner"], a[href="/direct/inbox/"] { display: none !important; }
  `;

  /** The link of the video in the middle of the screen, or null. */
  function currentLink() {
    if (!TT) {
      const m = location.pathname.match(/\/reels?\/([A-Za-z0-9_-]+)/);
      return m ? `https://www.instagram.com/reel/${m[1]}/` : null;
    }
    const own = location.pathname.match(/\/video\/(\d+)/);
    if (own) return `https://www.tiktok.com/@/video/${own[1]}`;
    const mid = innerHeight / 2;
    const v = [...document.querySelectorAll("video")].find(x => { const r = x.getBoundingClientRect(); return r.top < mid && r.bottom > mid; });
    const box = v && (v.closest("article") || v.closest("[data-e2e]") || v.parentElement);
    const w = box && (box.querySelector('[id^="xgwrapper-"]') || v.closest('[id^="xgwrapper-"]'));
    const id = w && w.id.split("-").pop();
    return id && /^\d+$/.test(id) ? `https://www.tiktok.com/@/video/${id}` : null;
  }

  function flash(btn, text) {
    const was = btn.textContent;
    btn.textContent = text;
    setTimeout(() => { btn.textContent = was; }, 1500);
  }

  function save(btn) {
    const link = currentLink();
    if (!link) { flash(btn, "No video here"); return; }
    location.href = "https://save.quipu.invalid/?url=" + encodeURIComponent(link);
  }

  function mount() {
    if (!document.documentElement) return;
    if (!document.getElementById("quipu-css")) {
      const st = document.createElement("style");
      st.id = "quipu-css";
      st.textContent = CSS + `
        #quipu-save { position: fixed; z-index: 2147483647; top: 14px; left: 50%; transform: translateX(-50%);
          height: 40px; padding: 0 18px; border-radius: 20px; border: 1px solid rgba(255,255,255,.18);
          background: rgba(28,28,30,.86); color: #fff; font: 600 15px/40px system-ui, sans-serif; cursor: pointer;
          backdrop-filter: blur(12px); box-shadow: 0 4px 18px rgba(0,0,0,.35); }
        #quipu-save:hover { background: rgba(44,44,46,.92); }`;
      document.documentElement.appendChild(st);
    }
    if (!document.getElementById("quipu-save") && document.body) {
      const b = document.createElement("button");
      b.id = "quipu-save";
      b.type = "button";
      b.textContent = "Save for…";
      b.title = "Save this video for someone (S)";
      b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); save(b); });
      document.body.appendChild(b);
    }
  }

  addEventListener("keydown", e => {
    const t = e.target;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName));
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "s" || e.key === "S")) {
      const b = document.getElementById("quipu-save");
      if (b) { e.preventDefault(); save(b); }
    }
  }, true);
  mount();
  document.addEventListener("DOMContentLoaded", mount);
  setInterval(mount, 1500); // the sites rebuild their pages; put the button back if it was removed
})();
