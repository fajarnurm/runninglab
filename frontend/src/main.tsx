import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { setSessionToken } from "./api";
import "./styles.css";

// Strava mengembalikan pengguna ke frontend dengan #session=<token>.
const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
if (hash.get("session")) {
  setSessionToken(hash.get("session") as string);
  history.replaceState(null, "", location.pathname + location.search);
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
