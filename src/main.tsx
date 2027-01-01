/* Entry: styles, the liquid-glass refraction switch (Chromium only), and the React root. */
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyUiSize } from "./state/uiSize";
/* Roboto ships inside the app: a network font would block the first paint when offline. */
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "./styles/base.css";
import "./styles/list.css";
import "./styles/chrome.css";
import "./styles/chat.css";
import "./styles/record.css";
import "./styles/sheets.css";
import "./styles/spage.css";
import "./styles/people.css";
import "./styles/motion.css";

/* The SVG displacement filter (#lg in index.html) only works as a backdrop-filter in Chromium. */
if (/Chrome\//.test(navigator.userAgent)) document.documentElement.classList.add("lg-on");

applyUiSize();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
