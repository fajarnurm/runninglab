import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import type { AuthStatus } from "./types";
import { Badge, ErrorBox, Loading } from "./components/ui";
import Overview from "./pages/Overview";
import Runs from "./pages/Runs";
import Trends from "./pages/Trends";
import WellnessPage from "./pages/Wellness";
import Training from "./pages/Training";
import RoutePage from "./pages/Route";
import LeaderboardPage from "./pages/Leaderboard";
import Settings from "./pages/Settings";
const RecapPage = lazy(() => import("./pages/Recap"));

class RecapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return (
      <div className="card" role="alert">
        <h3>Could not load Year of Sport Recap</h3>
        <p className="muted">Reload the page to try the latest version.</p>
        <button type="button" onClick={() => {
          const url = new URL("/recap", window.location.origin);
          url.searchParams.set("refresh", String(Date.now()));
          window.location.replace(url.href);
        }}>Reload recap</button>
      </div>
    );
    return this.props.children;
  }
}

function pageFromLocation(): Page {
  return window.location.pathname.replace(/\/+$/, "") === "/recap" ? "recap" : "overview";
}


type Page =
  | "overview"
  | "runs"
  | "trends"
  | "wellness"
  | "training"
  | "route"
  | "leaderboard"
  | "recap"
  | "settings";

const NAV: { id: Page; label: string; sub: string; feature?: string }[] = [
  { id: "overview", label: "Overview", sub: "Readiness and recent activity" },
  { id: "runs", label: "Run data", sub: "Filter road, trail, and treadmill runs", feature: "runs" },
  { id: "trends", label: "Trends", sub: "Daily, weekly, monthly, and yearly", feature: "trends" },
  { id: "wellness", label: "Wellness", sub: "Sleep, HRV, RHR, VO2 max, and training load", feature: "wellness" },
  { id: "training", label: "Training plan", sub: "Training recommendations based on your data", feature: "recommendations" },
  { id: "route", label: "Routes and races", sub: "GPX analysis and trail race strategy", feature: "route" },
  { id: "leaderboard", label: "Leaderboard", sub: "Weekly club leaderboard", feature: "club" },
  { id: "recap", label: "Year of Sport Recap", sub: "Create images and videos from FIT or GPX files" },
  { id: "settings", label: "Connections", sub: "COROS OAuth, sync, and MCP tools" },
];

export default function App() {
  const [page, setPage] = useState<Page>(pageFromLocation);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [features, setFeatures] = useState<string[] | null>(null);

  const navigate = useCallback((next: Page) => {
    setPage(next);
    if (next === "recap" && window.location.pathname !== "/recap")
      window.history.pushState(null, "", "/recap");
    else if (next !== "recap" && pageFromLocation() === "recap")
      window.history.pushState(null, "", "/");
  }, []);

  useEffect(() => {
    const onPopState = () => setPage(pageFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const refreshAuth = useCallback(() => {
    api
      .authStatus()
      .then(setAuth)
      .catch((e) => setErr((e as Error).message));
  }, []);

  useEffect(refreshAuth, [refreshAuth]);

  useEffect(() => {
    api
      .health()
      .then((h) => setFeatures((h as { features?: string[] }).features ?? null))
      .catch(() => setFeatures(null));
  }, []);

  // Pages not supported by the active backend are hidden.
  const nav = NAV.filter((n) => !n.feature || !features || features.includes(n.feature));
  const active = nav.find((n) => n.id === page) ?? nav[0];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            <svg className="brand-mark" viewBox="0 0 64 48" aria-hidden="true">
              <text x="1" y="37" className="brand-mark-letters">RL</text>
              <path d="M45 42h8l5-5" className="brand-mark-accent" />
            </svg>
            <span className="brand-name">Fajar&apos;s <span>Running Lab</span></span>
          </div>
        </div>
        {nav.map((n) => (
          <button key={n.id} className={`nav-item ${page === n.id ? "active" : ""} ${n.id === "recap" ? "nav-item-new" : ""}`} onClick={() => navigate(n.id)}>
            {n.label}
            {n.id === "recap" && <span className="nav-new-badge">NEW</span>}
          </button>
        ))}
        <div className="sidebar-foot">
          {auth?.connected ? auth.issuer ?? "COROS" : "Not connected"}
        </div>
      </aside>

      <main className="page">
        <div className="page-head">
          <div>
            <h2>{active.label}</h2>
            <div className="sub">{active.sub}</div>
          </div>
          <div style={{ flex: 1 }} />
          {auth?.connected ? <Badge tone="ok">COROS connected</Badge> : <Badge tone="off">Not connected</Badge>}
        </div>

        {err && page !== "recap" && (
          <div style={{ marginBottom: 16 }}>
            <ErrorBox msg={err} onRetry={refreshAuth} />
          </div>
        )}

        {page === "recap" ? (
          <Suspense fallback={<Loading label="Loading recap…" />}><RecapPage /></Suspense>
        ) : !auth && !err ? (
          <Loading label="Connecting to Fajar's Running Lab backend…" />
        ) : err ? (
          <Settings auth={auth ?? { connected: false }} onAuthChange={refreshAuth} />
        ) : !auth?.connected && page !== "settings" ? (
          <div className="card">
            <h3>Connect COROS first</h3>
            <p className="muted">
              The dashboard needs a COROS OAuth token. Open <b>Connections</b> to sign in, then sync your data.
            </p>
            <button onClick={() => navigate("settings")}>Open Connections</button>
          </div>
        ) : (
          <>
            {page === "overview" && <Overview onGoto={(p) => navigate(p as Page)} />}
            {page === "runs" && <Runs />}
            {page === "trends" && <Trends />}
            {page === "wellness" && <WellnessPage />}
            {page === "training" && <Training />}
            {page === "route" && <RoutePage />}
            {page === "leaderboard" && <LeaderboardPage />}
            {page === "settings" && <Settings auth={auth} onAuthChange={refreshAuth} />}
          </>
        )}
      </main>
    </div>
  );
}
