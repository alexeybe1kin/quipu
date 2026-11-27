/* Entry: styles, the liquid-glass refraction switch (Chromium only), and the React root. */
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/base.css";
import "./styles/list.css";
import "./styles/chrome.css";
import "./styles/chat.css";
import "./styles/sheets.css";

/* The SVG displacement filter (#lg in index.html) only works as a backdrop-filter in Chromium. */
if (/Chrome\//.test(navigator.userAgent)) document.documentElement.classList.add("lg-on");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
