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
        <h3>Recap belum dapat dimuat</h3>
        <p className="muted">Muat ulang halaman untuk mencoba versi terbaru.</p>
        <button type="button" onClick={() => {
          const url = new URL("/recap", window.location.origin);
          url.searchParams.set("refresh", String(Date.now()));
          window.location.replace(url.href);
        }}>Muat ulang Recap</button>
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
  { id: "overview", label: "Ringkasan", sub: "Kesiapan dan aktivitas terbaru" },
  { id: "runs", label: "Data Lari", sub: "Filter lari, trail, treadmill", feature: "runs" },
  { id: "trends", label: "Tren", sub: "Harian, mingguan, bulanan, tahunan", feature: "trends" },
  { id: "wellness", label: "Kesehatan", sub: "Tidur, HRV, RHR, VO2max, beban latihan", feature: "wellness" },
  { id: "training", label: "Menu Latihan", sub: "Rekomendasi program dari data Anda", feature: "recommendations" },
  { id: "route", label: "Rute dan Race", sub: "Bedah GPX dan strategi trail race", feature: "route" },
  { id: "leaderboard", label: "Leaderboard", sub: "Papan skor mingguan anggota club", feature: "club" },
  { id: "recap", label: "Recap", sub: "Buat gambar dan video dari file FIT atau GPX" },
  { id: "settings", label: "Koneksi", sub: "OAuth COROS, sync, tool MCP" },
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

  // Halaman yang belum didukung backend aktif disembunyikan.
  const nav = NAV.filter((n) => !n.feature || !features || features.includes(n.feature));
  const active = nav.find((n) => n.id === page) ?? nav[0];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            Fajar&apos;s <span>Running Lab</span>
          </div>
        </div>
        {nav.map((n) => (
          <button key={n.id} className={`nav-item ${page === n.id ? "active" : ""}`} onClick={() => navigate(n.id)}>
            {n.label}
          </button>
        ))}
        <div className="sidebar-foot">
          {auth?.connected ? auth.issuer ?? "COROS" : "belum terhubung"}
        </div>
      </aside>

      <main className="page">
        <div className="page-head">
          <div>
            <h2>{active.label}</h2>
            <div className="sub">{active.sub}</div>
          </div>
          <div style={{ flex: 1 }} />
          {auth?.connected ? <Badge tone="ok">Terhubung COROS</Badge> : <Badge tone="off">Belum terhubung</Badge>}
        </div>

        {err && page !== "recap" && (
          <div style={{ marginBottom: 16 }}>
            <ErrorBox msg={err} onRetry={refreshAuth} />
          </div>
        )}

        {page === "recap" ? (
          <Suspense fallback={<Loading label="Memuat Recap…" />}><RecapPage /></Suspense>
        ) : !auth && !err ? (
          <Loading label="Menghubungi backend Fajar's Running Lab…" />
        ) : err ? (
          <Settings auth={auth ?? { connected: false }} onAuthChange={refreshAuth} />
        ) : !auth?.connected && page !== "settings" ? (
          <div className="card">
            <h3>Hubungkan COROS dulu</h3>
            <p className="muted">
              Dashboard butuh token OAuth COROS. Buka menu <b>Koneksi</b> untuk login, lalu jalankan Sync.
            </p>
            <button onClick={() => navigate("settings")}>Buka Koneksi</button>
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
