import { useCallback, useEffect, useState } from "react";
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

type Page =
  | "overview"
  | "runs"
  | "trends"
  | "wellness"
  | "training"
  | "route"
  | "leaderboard"
  | "settings";

const NAV: { id: Page; label: string; sub: string; feature?: string }[] = [
  { id: "overview", label: "Ringkasan", sub: "Kesiapan dan aktivitas terbaru" },
  { id: "runs", label: "Data Lari", sub: "Filter lari, trail, treadmill", feature: "runs" },
  { id: "trends", label: "Tren", sub: "Harian, mingguan, bulanan, tahunan", feature: "trends" },
  { id: "wellness", label: "Kesehatan", sub: "Tidur, HRV, RHR, VO2max, beban latihan", feature: "wellness" },
  { id: "training", label: "Menu Latihan", sub: "Rekomendasi program dari data Anda", feature: "recommendations" },
  { id: "route", label: "Rute dan Race", sub: "Bedah GPX dan strategi trail race", feature: "route" },
  { id: "leaderboard", label: "Leaderboard", sub: "Papan skor mingguan anggota club", feature: "club" },
  { id: "settings", label: "Koneksi", sub: "OAuth COROS, sync, tool MCP" },
];

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [features, setFeatures] = useState<string[] | null>(null);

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

  if (!auth && !err) {
    return (
      <div style={{ padding: 24 }}>
        <Loading label="Menghubungi backend Fajar's Running Lab…" />
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            Fajar&apos;s <span>Running Lab</span>
          </div>
        </div>
        {nav.map((n) => (
          <button key={n.id} className={`nav-item ${page === n.id ? "active" : ""}`} onClick={() => setPage(n.id)}>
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

        {err && (
          <div style={{ marginBottom: 16 }}>
            <ErrorBox msg={err} onRetry={refreshAuth} />
          </div>
        )}

        {err ? (
          <Settings auth={auth ?? { connected: false }} onAuthChange={refreshAuth} />
        ) : !auth?.connected && page !== "settings" ? (
          <div className="card">
            <h3>Hubungkan COROS dulu</h3>
            <p className="muted">
              Dashboard butuh token OAuth COROS. Buka menu <b>Koneksi</b> untuk login, lalu jalankan Sync.
            </p>
            <button onClick={() => setPage("settings")}>Buka Koneksi</button>
          </div>
        ) : (
          <>
            {page === "overview" && <Overview onGoto={(p) => setPage(p as Page)} />}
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
