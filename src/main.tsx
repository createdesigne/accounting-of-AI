import React from "react";
import { createRoot } from "react-dom/client";
const App = React.lazy(() => import("./App"));
import SimpleApp from "./simple/SimpleApp";
import { AiSettingsProvider } from "./AiSettings";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {new URLSearchParams(location.search).get("legacy") === "1" ? <React.Suspense fallback={<p>以前の帳簿を読み込み中…</p>}><AiSettingsProvider><App /></AiSettingsProvider></React.Suspense> : <SimpleApp />}
  </React.StrictMode>,
);
