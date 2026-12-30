import type {
  Activity,
  AuthStatus,
  ClubMe,
  LeaderboardResp,
  Recommendation,
  RouteOut,
  RunsResp,
  TrackResp,
  TrendBucket,
  Wellness,
} from "./types";

/**
 * Alamat backend. Urutan prioritas: override runtime (window), nilai build
 * (VITE_API_BASE), then the saved selection in Connections, lalu localhost.
 */
const BUILD_API_BASE = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE ?? ""
).trim();
const RUNTIME_API_BASE =
  (window as unknown as { __RUNNINGLAB_API__?: string }).__RUNNINGLAB_API__ || BUILD_API_BASE;
const LOOPBACK = ["127.0.0.1", "localhost", "::1", "[::1]"];

const STORAGE_KEY = "runninglab_api_base";

export function apiBase(): string {
  if (RUNTIME_API_BASE) return RUNTIME_API_BASE.replace(/\/$/, "");
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return saved.replace(/\/$/, "");
  } catch {
    // localStorage bisa diblokir, jatuh ke default
  }
  return LOOPBACK.includes(location.hostname) ? "" : "http://127.0.0.1:8787";
}

export function setApiBase(url: string): void {
  try {
    if (url.trim()) localStorage.setItem(STORAGE_KEY, url.trim().replace(/\/$/, ""));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // abaikan
  }
}

const TOKEN_KEY = "runninglab_api_token";
const SESSION_KEY = "runninglab_session";

export function sessionToken(): string {
  try {
    return localStorage.getItem(SESSION_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setSessionToken(value: string): void {
  try {
    if (value) localStorage.setItem(SESSION_KEY, value);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // abaikan
  }
}

export function apiToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setApiToken(token: string): void {
  try {
    if (token.trim()) localStorage.setItem(TOKEN_KEY, token.trim());
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // abaikan
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const token = apiToken() || sessionToken();
  try {
    res = await fetch(`${apiBase()}/api${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...init,
    });
  } catch {
    throw new Error(
      `Could not reach ${apiBase() || location.origin}. Common causes: (1) the backend is not running; start it with "bash scripts/run.sh"; (2) Chrome is blocking local network access from this HTTPS page; allow it from the address bar; (3) the backend address is incorrect; update it in Connections.`,
    );
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as any)?.error ?? `HTTP ${res.status}`);
  return body as T;
}

export type SourceId = "coros" | "strava" | "both";

export type SourceInfo = {
  active: SourceId;
  sources: { id: string; label: string; connected: boolean; count: number }[];
};

export type StravaStatus = {
  configured: boolean;
  connected: boolean;
  athlete: string | null;
  expires_at: number | null;
  redirect_uri: string;
  scope: string;
};

export const api = {
  health: () => call<{ ok: boolean; version: string }>("/health"),
  authStatus: () => call<AuthStatus>("/auth/status"),
  loginStart: () =>
    call<{ state: string; login_url: string; interval_seconds: number; session_token: string }>(
      "/auth/login/start",
      { method: "POST", body: "{}" },
    ),
  loginPoll: (state: string) =>
    call<{ status: string }>("/auth/login/poll", {
      method: "POST",
      body: JSON.stringify({ state }),
    }),
  logout: (provider: "coros" | "strava" = "coros") =>
    call<{ ok: boolean; provider: string }>("/auth/logout", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  stravaLoginUrl: () => `${apiBase() || location.origin}/api/strava/login`,

  sync: (days: number) =>
    call<{ saved: number; rows_found: number; start: string; end: string }>("/sync", {
      method: "POST",
      body: JSON.stringify({ days }),
    }),

  runs: (kind: string, days: number) => call<RunsResp>(`/runs?kind=${kind}&days=${days}`),
  recapCorosActivities: () => call<{ rows: Activity[] }>("/recap/activities?limit=300"),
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
  track: (labelId: string, source: string) =>
    call<TrackResp>(
      `/activity/track?label_id=${encodeURIComponent(labelId)}&source=${encodeURIComponent(source)}`,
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

  config: () => call<{ strava_configured: boolean; mcp_url: string }>("/config"),
  clubMe: () => call<ClubMe>("/club/me"),
  clubJoin: (displayName: string) =>
    call<{ ok: boolean; display_name: string }>("/club/join", {
      method: "POST",
      body: JSON.stringify({ display_name: displayName }),
    }),
  clubLeave: () => call<{ ok: boolean }>("/club/leave", { method: "POST", body: "{}" }),
  leaderboard: (week: string) => call<LeaderboardResp>(`/club/leaderboard?week=${encodeURIComponent(week)}`),
  source: () => call<SourceInfo>("/source"),
  setSource: (source: SourceId) =>
    call<{ ok: boolean; active: SourceId }>("/source", {
      method: "POST",
      body: JSON.stringify({ source }),
    }),
  stravaStatus: () => call<StravaStatus>("/strava/status"),
  stravaConfig: (client_id: string, client_secret: string) =>
    call<{ ok: boolean }>("/strava/config", {
      method: "POST",
      body: JSON.stringify({ client_id, client_secret }),
    }),
  stravaAuthUrl: () => call<{ url: string; redirect_uri: string }>("/strava/auth/url"),
  stravaLogout: () => call<{ ok: boolean }>("/strava/logout", { method: "POST" }),
  stravaSync: (days = 730) =>
    call<{ ok: boolean; fetched: number; saved: number; days: number; athlete?: string | null }>(
      "/strava/sync",
      { method: "POST", body: JSON.stringify({ days }) },
    ),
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
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

export const SPORT_LABEL: Record<number, string> = {
  100: "Run",
  101: "Treadmill",
  102: "Trail run",
  402: "Strength",
  900: "Walking",
};

export const KIND_LABEL: Record<string, string> = {
  run: "All runs",
  road: "Run",
  trail: "Trail run",
  indoor: "Treadmill",
  all: "All activities",
};
