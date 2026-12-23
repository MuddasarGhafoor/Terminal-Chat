// React entry point. Mounts the single-window application.
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles/global.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("root container missing from index.html");
}

// The browser menu ("Reload", "Print", ...) would give the terminal away. Text
// fields keep it for cut, copy and paste.
window.addEventListener("contextmenu", (e) => {
  if (!(e.target as Element).closest("input, textarea")) e.preventDefault();
});

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
