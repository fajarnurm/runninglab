import type { AuthStatus, Recommendation, RouteOut, RunsResp, TrendBucket, Wellness } from "./types";

/** Backend Rust tidak ikut ke GitHub Pages, jadi UI statis memanggil backend lokal. */
const RUNTIME_API_BASE = (window as unknown as { __RUNNINGLAB_API__?: string }).__RUNNINGLAB_API__;
const LOOPBACK = ["127.0.0.1", "localhost", "::1", "[::1]"];

export function apiBase(): string {
  if (RUNTIME_API_BASE) return RUNTIME_API_BASE.replace(/\/$/, "");
  return LOOPBACK.includes(location.hostname) ? "" : "http://127.0.0.1:8787";
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api${path}`, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch {
    throw new Error(
      `Backend lokal tidak terjangkau di ${apiBase() || location.origin}. Jalankan "bash scripts/run.sh" di laptop, lalu muat ulang halaman.`,
    );
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as any)?.error ?? `HTTP ${res.status}`);
  return body as T;
}

export const api = {
  health: () => call<{ ok: boolean; version: string }>("/health"),
  authStatus: () => call<AuthStatus>("/auth/status"),
  loginStart: () =>
    call<{ login_url: string; poll_interval_seconds: number }>("/auth/login/start", { method: "POST" }),
  loginPoll: () => call<{ status: string }>("/auth/login/poll", { method: "POST" }),
  logout: () => call<{ connected: boolean }>("/auth/logout", { method: "POST" }),

  sync: (days: number) =>
    call<{ saved: number; rows_found: number; start: string; end: string }>("/sync", {
      method: "POST",
      body: JSON.stringify({ days }),
    }),

  runs: (kind: string, days: number) => call<RunsResp>(`/runs?kind=${kind}&days=${days}`),
  trends: (granularity: string, kind: string, periods = 24) =>
    call<{ granularity: string; kind: string; buckets: TrendBucket[] }>(
      `/trends?granularity=${granularity}&kind=${kind}&periods=${periods}`,
    ),
  wellness: () => call<Wellness>("/wellness"),
  recommendations: (goal: string) => call<Recommendation>(`/recommendations?goal=${goal}`),
  analyseRoute: (payload: {
    gpx?: string;
    points?: number[][];
    target_sec?: number;
    target_pace?: number;
  }) =>
    call<RouteOut>("/route/analyse", { method: "POST", body: JSON.stringify(payload) }),
  detail: (labelId: string, sportType: number) =>
    call<{ detail: string; laps: unknown }>(
      `/activities/detail?label_id=${encodeURIComponent(labelId)}&sport_type=${sportType}`,
    ),
  syncElevation: (limit = 40) =>
    call<{ updated: number; failures: number; remaining: number; total_pending: number }>(
      "/sync/elevation",
      { method: "POST", body: JSON.stringify({ limit }) },
    ),
  scheduleCreate: (date: string, course: any) =>
    call<{ ok: boolean; result: string }>("/schedule", {
      method: "POST",
      body: JSON.stringify({ date, course }),
    }),
  scheduleList: () => call<{ start: string; end: string; schedule: string }>("/schedule/list"),

  tools: () => call<{ count: number; tools: { name: string; description: string }[] }>("/tools"),
};

export const fmtDuration = (sec: number) => {
  if (!sec || sec <= 0) return "–";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
};

export const fmtPace = (secPerKm: number) => {
  if (!secPerKm || secPerKm <= 0) return "–";
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

export const fmtHours = (sec: number) => {
  if (!sec || sec <= 0) return "–";
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h}j ${m}m` : `${m}m`;
};

export const SPORT_LABEL: Record<number, string> = {
  100: "Lari",
  101: "Treadmill",
  102: "Trail run",
  402: "Strength",
  900: "Jalan kaki",
};

export const KIND_LABEL: Record<string, string> = {
  run: "Semua lari",
  road: "Lari",
  trail: "Trail run",
  indoor: "Treadmill",
  all: "Semua aktivitas",
};
