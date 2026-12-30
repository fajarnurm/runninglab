// Fajar's Running Lab - backend Cloudflare Workers + D1
// Multi-user: setiap pengunjung login sendiri lewat COROS atau Strava.
import { McpClient } from "./mcp";
import * as club from "./club";
import * as clubStore from "./club-store";
import * as coros from "./coros";
import * as strava from "./strava";
import { parseRecords, toActivity } from "./parsers";
import * as health from "./health";
import * as plan from "./plan";
import * as route from "./route";
import * as store from "./store";

export interface Env {
  DB: D1Database;
  MCP_URL: string;
  COROS_ISSUER: string;
  MCP_CLIENT_NAME: string;
  MCP_SCOPE: string;
  FRONTEND_URL: string;
  APP_BASE_URL?: string;
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  /** Bila diisi, login Strava hanya untuk yang tahu kode ini. */
  CLUB_INVITE_CODE?: string;
  /** Daftar athlete ID Strava yang boleh memakai aplikasi (dipisah koma). */
  STRAVA_ALLOWED_ATHLETES?: string;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "Content-Type, Authorization",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400",
};

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS },
  });

const fail = (message: string, status = 400): Response => json({ error: message }, status);

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const isoDate = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

const isRunFamily = (code: number) => code === 100 || code === 101 || code === 102;

function kindMatch(kind: string, code: number): boolean {
  switch (kind) {
    case "road":
      return code === 100;
    case "trail":
      return code === 102;
    case "indoor":
      return code === 101;
    case "run":
      return isRunFamily(code);
    default:
      return true;
  }
}

/** Kunci minggu ISO, mis. 2026W49 */
function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${target.getUTCFullYear()}W${pad(week)}`;
}

const daysAgo = (days: number): string =>
  isoDate(new Date(Date.now() - days * 86400000));

// ---------- auth ----------

async function requireUser(req: Request, env: Env): Promise<string | null> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return store.userFromSession(env.DB, token);
}

async function bearerSession(req: Request): Promise<string> {
  const header = req.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

/** Pakai sesi yang ada, atau buat user + sesi baru. */
async function sessionOrCreate(req: Request, env: Env): Promise<{ userId: string; token: string }> {
  const existing = await bearerSession(req);
  if (existing) {
    const userId = await store.userFromSession(env.DB, existing);
    if (userId) return { userId, token: existing };
  }
  return store.createUserWithSession(env.DB);
}

async function ensureCorosToken(env: Env, userId: string) {
  const token = await store.getToken(env.DB, userId, "coros");
  if (!token) throw new Error("COROS is not connected");
  if (token.expires_at > Date.now() + 120_000 && token.access_token) {
    return { ...token, client_id: token.client_id ?? "" };
  }
  const issuer = await coros.resolveIssuer(env.COROS_ISSUER);
  const refreshed = await coros.refreshToken(issuer, {
    access_token: token.access_token,
    refresh_token: token.refresh_token ?? "",
    expires_at: token.expires_at,
    client_id: token.client_id ?? "",
  });
  await store.saveToken(env.DB, userId, "coros", {
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token,
    expires_at: refreshed.expires_at,
    client_id: refreshed.client_id,
  });
  return { ...refreshed, client_id: refreshed.client_id };
}

async function ensureStravaToken(env: Env, userId: string) {
  const token = await store.getToken(env.DB, userId, "strava");
  if (!token) throw new Error("Strava is not connected");
  if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
    throw new Error("STRAVA_CLIENT_ID/SECRET are not configured on the Worker");
  }
  const current: strava.StravaToken = {
    access_token: token.access_token,
    refresh_token: token.refresh_token ?? "",
    expires_at: token.expires_at,
    athlete: token.meta?.athlete,
  };
  if (token.expires_at > Math.floor(Date.now() / 1000) + 120) return current;
  const refreshed = await strava.refresh(env.STRAVA_CLIENT_ID, env.STRAVA_CLIENT_SECRET, current);
  await store.saveToken(env.DB, userId, "strava", {
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token,
    expires_at: refreshed.expires_at,
    meta: { athlete: refreshed.athlete, athlete_id: refreshed.athlete_id },
  });
  return refreshed;
}

// ---------- sync ----------

async function syncCoros(env: Env, userId: string, days: number) {
  const token = await ensureCorosToken(env, userId);
  const client = new McpClient(env.MCP_URL, `Bearer ${token.access_token}`);
  const LIMIT = 100;
  const found = new Map<string, ReturnType<typeof parseRecords>[number]>();

  const end = new Date();
  const start = new Date(Date.now() - days * 86400000);
  const windows: Array<[Date, Date]> = [[start, end]];
  let calls = 0;

  while (windows.length > 0 && calls < 40) {
    const pair = windows.pop()!;
    const [ws, we] = pair;
    calls += 1;
    const text = await client.callTool("querySportRecords", {
      startDate: ymd(ws),
      endDate: ymd(we),
      limit: LIMIT,
    });
    const batch = parseRecords(text);
    const saturated = batch.length >= LIMIT;
    if (saturated && ws.getTime() < we.getTime()) {
      const span = we.getTime() - ws.getTime();
      const mid = new Date(ws.getTime() + Math.max(86400000, Math.floor(span / 2)));
      windows.push([ws, mid]);
      windows.push([new Date(mid.getTime() + 86400000), we]);
      continue;
    }
    for (const row of batch) {
      if (row.label_id) found.set(row.label_id, row);
    }
  }

  const rows = [...found.values()]
    .map((row) => toActivity(row, userId))
    .filter((r): r is store.Activity => r !== null);
  const saved = await store.upsertActivities(env.DB, rows);
  return { rows_found: rows.length, saved, calls, start: isoDate(start), end: isoDate(end) };
}

// ---------- handlers ----------

async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "";
  const method = req.method;

  if (path === "/api/health") {
    return json({
      ok: true,
      service: "runninglab-worker",
      mcp: env.MCP_URL,
      features: [
        "activities",
        "runs",
        "trends",
        "wellness",
        "recommendations",
        "route",
        "club",
        "source",
        "coros",
        "strava",
      ],
    });
  }

  if (path === "/api/config" && method === "GET") {
    return json({
      strava_configured: Boolean(env.STRAVA_CLIENT_ID && env.STRAVA_CLIENT_SECRET),
      frontend_url: env.FRONTEND_URL ?? null,
      mcp_url: env.MCP_URL,
    });
  }

  if (path === "/api/tools" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Not connected", 401);
    const token = await ensureCorosToken(env, userId);
    const client = new McpClient(env.MCP_URL, `Bearer ${token.access_token}`);
    const tools = await client.listTools();
    return json({ count: tools.length, tools });
  }

  // --- status & login ---
  if (path === "/api/auth/status" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ connected: false, user: null, providers: {} });
    const [corosTok, stravaTok] = await Promise.all([
      store.getToken(env.DB, userId, "coros"),
      store.getToken(env.DB, userId, "strava"),
    ]);
    return json({
      connected: Boolean(corosTok || stravaTok),
      user: userId,
      providers: {
        coros: corosTok
          ? { connected: true, expires_at: Math.floor(corosTok.expires_at / 1000) }
          : { connected: false },
        strava: stravaTok
          ? {
              connected: true,
              athlete: stravaTok.meta?.athlete ?? null,
              athlete_id: stravaTok.meta?.athlete_id ?? null,
            }
          : { connected: false },
      },
    });
  }

  if (path === "/api/auth/login/start" && method === "POST") {
    const { userId, token } = await sessionOrCreate(req, env);
    const issuer = await coros.resolveIssuer(env.COROS_ISSUER);
    const base = env.APP_BASE_URL ?? url.origin;
    const pending = await coros.startLogin({
      issuer,
      mcpUrl: env.MCP_URL,
      clientName: env.MCP_CLIENT_NAME ?? "Fajar's Running Lab",
      redirectUri: `${base}/api/auth/callback`,
      scope: env.MCP_SCOPE ?? "openid offline_access mcp.tools",
    });
    await store.savePending(env.DB, pending.state, userId, "coros", pending);
    return json({
      state: pending.state,
      login_url: pending.login_url,
      interval_seconds: pending.interval_seconds,
      session_token: token,
    });
  }

  if (path === "/api/auth/login/poll" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Unknown session. Please sign in again.", 401);
    const body: any = await req.json().catch(() => ({}));
    const state = String(body.state ?? "");
    const pendingRow = await store.loadPending(env.DB, state);
    if (!pendingRow || pendingRow.user_id !== userId) return fail("Sign-in session not found", 404);
    const issuer = await coros.resolveIssuer(env.COROS_ISSUER);
    const base = env.APP_BASE_URL ?? url.origin;
    try {
      const token = await coros.pollLogin(issuer, `${base}/api/auth/callback`, pendingRow.payload);
      if (!token) return json({ status: "pending" });
      await store.saveToken(env.DB, userId, "coros", {
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_at: token.expires_at,
        client_id: token.client_id,
      });
      await store.dropPending(env.DB, state);
      return json({ status: "connected" });
    } catch (err) {
      await store.dropPending(env.DB, state);
      return fail((err as Error).message, 400);
    }
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("No active session", 401);
    const body: any = await req.json().catch(() => ({}));
    const provider = body.provider === "strava" ? "strava" : "coros";
    await store.deleteToken(env.DB, userId, provider);
    return json({ ok: true, provider });
  }

  // --- Strava OAuth ---
  if (path === "/api/strava/status" && method === "GET") {
    const userId = await requireUser(req, env);
    const token = userId ? await store.getToken(env.DB, userId, "strava") : null;
    return json({
      configured: Boolean(env.STRAVA_CLIENT_ID && env.STRAVA_CLIENT_SECRET),
      connected: Boolean(token),
      athlete: token?.meta?.athlete ?? null,
      expires_at: token ? Math.floor(token.expires_at) : null,
      redirect_uri: `${env.APP_BASE_URL ?? url.origin}/api/strava/callback`,
      scope: strava.SCOPE,
    });
  }

  if (path === "/api/strava/login" && method === "GET") {
    const invite = (url.searchParams.get("invite") ?? "").trim();
    if (
      env.STRAVA_CLIENT_ID &&
      env.STRAVA_CLIENT_SECRET &&
      env.CLUB_INVITE_CODE &&
      invite !== env.CLUB_INVITE_CODE
    ) {
      return new Response(
        `<!doctype html><meta charset="utf-8"><title>Perlu kode undangan</title>
         <div style="font-family:system-ui;max-width:34rem;margin:12vh auto;padding:24px;border:1px solid #e5e5e5;border-radius:12px">
           <h1 style="font-size:1.05rem;margin:0 0 8px">Perlu kode undangan club</h1>
           <p style="color:#555;font-size:14px;line-height:1.5">
             Login Strava di server ini dibatasi untuk anggota club. Minta kode undangan ke admin.
           </p>
           <p style="font-size:14px"><a href="${env.FRONTEND_URL ?? "/"}">Return to dashboard</a></p>
         </div>`,
        { status: 403, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }

    if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
      return new Response(
        `<!doctype html><meta charset="utf-8"><title>Strava belum aktif</title>
         <div style="font-family:system-ui;max-width:34rem;margin:12vh auto;padding:24px;border:1px solid #e5e5e5;border-radius:12px">
           <h1 style="font-size:1.05rem;margin:0 0 8px">Strava belum aktif di server ini</h1>
           <p style="color:#555;font-size:14px;line-height:1.5">
             Pemilik aplikasi perlu memasang <code>STRAVA_CLIENT_ID</code> dan
             <code>STRAVA_CLIENT_SECRET</code> sekali saja. Setelah itu tombol Masuk dengan
             Strava berfungsi untuk semua anggota club.
           </p>
           <p style="font-size:14px"><a href="${env.FRONTEND_URL ?? "/"}">Return to dashboard</a></p>
         </div>`,
        { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    const { userId, token } = await sessionOrCreate(req, env);
    const base = env.APP_BASE_URL ?? url.origin;
    const state = crypto.randomUUID().replace(/-/g, "");
    await store.savePending(env.DB, state, userId, "strava", { session_token: token });
    const target = strava.authorizeUrl(env.STRAVA_CLIENT_ID, `${base}/api/strava/callback`, state);
    return new Response(null, { status: 302, headers: { location: target, ...CORS } });
  }

  if (path === "/api/strava/callback" && method === "GET") {
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const error = url.searchParams.get("error");
    const frontend = env.FRONTEND_URL ?? "/";
    if (error) return Response.redirect(`${frontend}#error=${encodeURIComponent(error)}`, 302);
    const pendingRow = await store.loadPending(env.DB, state);
    if (!pendingRow || !code) return Response.redirect(`${frontend}#error=state`, 302);
    try {
      const token = await strava.exchangeCode(
        env.STRAVA_CLIENT_ID!,
        env.STRAVA_CLIENT_SECRET!,
        code,
      );
      const allowed = (env.STRAVA_ALLOWED_ATHLETES ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      if (allowed.length > 0 && !allowed.includes(String(token.athlete_id ?? ""))) {
        await store.dropPending(env.DB, state);
        return Response.redirect(
          `${frontend}#error=${encodeURIComponent("This Strava account is not on the club member list")}`,
          302,
        );
      }

      await store.saveToken(env.DB, pendingRow.user_id, "strava", {
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_at: token.expires_at,
        meta: { athlete: token.athlete, athlete_id: token.athlete_id },
      });
      await store.dropPending(env.DB, state);
      const sessionToken = pendingRow.payload?.session_token ?? "";
      return Response.redirect(
        `${frontend}#session=${encodeURIComponent(sessionToken)}&provider=strava`,
        302,
      );
    } catch (err) {
      return Response.redirect(
        `${frontend}#error=${encodeURIComponent((err as Error).message.slice(0, 120))}`,
        302,
      );
    }
  }

  // --- sinkronisasi ---
  if (path === "/api/sync" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Not connected", 401);
    const body: any = await req.json().catch(() => ({}));
    const days = Math.min(1460, Math.max(1, Number(body.days ?? 365)));
    const result = await syncCoros(env, userId, days);
    return json({ ...result, days });
  }

  if (path === "/api/strava/sync" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Not connected", 401);
    const body: any = await req.json().catch(() => ({}));
    const days = Math.min(1460, Math.max(1, Number(body.days ?? 730)));
    const token = await ensureStravaToken(env, userId);
    const after = Math.floor(Date.now() / 1000) - days * 86400;
    const raw = await strava.fetchActivities(token.access_token, after);
    const rows = raw
      .map((a) => strava.mapActivity(a, userId))
      .filter((r): r is store.Activity => r !== null);
    const saved = await store.upsertActivities(env.DB, rows);
    return json({ ok: true, fetched: rows.length, saved, days });
  }

  // --- pilihan sumber ---
  // ---------- club & leaderboard ----------
  if (path === "/api/club/me" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ joined: false, display_name: null });
    const [member, names] = await Promise.all([
      clubStore.membership(env.DB, userId),
      clubStore.memberNames(env.DB),
    ]);
    return json({
      club: { id: clubStore.CLUB_ID, name: clubStore.CLUB_NAME },
      joined: Boolean(member),
      display_name: member?.display_name ?? null,
      member_count: names.length,
      members: names,
    });
  }

  if (path === "/api/club/join" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Masuk dengan Strava atau COROS dulu", 401);
    const body: any = await req.json().catch(() => ({}));
    const name = String(body.display_name ?? "").trim().slice(0, 40);
    if (name.length < 2) return fail("Nama tampilan minimal 2 karakter");
    await clubStore.joinClub(env.DB, userId, name);
    return json({ ok: true, display_name: name });
  }

  if (path === "/api/club/leave" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("No active session", 401);
    await clubStore.leaveClub(env.DB, userId);
    return json({ ok: true });
  }

  if (path === "/api/club/leaderboard" && method === "GET") {
    const userId = await requireUser(req, env);
    const weekParam = url.searchParams.get("week") ?? "0";
    const thisWeek = club.weekStart(new Date());

    let start: Date;
    let end: Date;
    let label: string;

    if (weekParam === "month") {
      start = club.addDays(thisWeek, -21);
      end = club.addDays(thisWeek, 7);
      label = "Last 4 weeks";
    } else {
      const offset = Number.parseInt(weekParam, 10);
      const safe = Number.isFinite(offset) ? Math.max(-12, Math.min(0, offset)) : 0;
      start = club.addDays(thisWeek, safe * 7);
      end = club.addDays(start, 7);
      label = safe === 0 ? "Minggu ini" : `${Math.abs(safe)} minggu lalu`;
    }

    const since = club.ymd(club.addDays(start, -1));
    const rows = await clubStore.memberActivities(env.DB, since);
    const mapped = rows.map((r) => ({
      date: r.date,
      sport_type: r.sport_type,
      distance_km: r.distance_km,
      pace_sec_per_km: r.pace_sec_per_km,
      gain_m: r.gain_m,
      display_name: r.display_name,
    }));

    const leaderboard = club.buildLeaderboard(mapped, club.ymd(start), club.ymd(end));
    const member = userId ? await clubStore.membership(env.DB, userId) : null;

    return json({
      club: { id: clubStore.CLUB_ID, name: clubStore.CLUB_NAME },
      period: { label, start: club.ymd(start), end: club.ymd(club.addDays(end, -1)) },
      active_members: new Set(rows.map((r) => r.display_name)).size,
      rows: leaderboard,
      me: member?.display_name ?? null,
    });
  }

  if (path === "/api/source" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ active: "coros", sources: [] });
    const [active, counts] = await Promise.all([
      store.getSource(env.DB, userId),
      store.countsBySource(env.DB, userId),
    ]);
    return json({
      active,
      sources: [
        { id: "coros", label: "COROS", connected: counts.coros > 0, count: counts.coros },
        { id: "strava", label: "Strava", connected: counts.strava > 0, count: counts.strava },
      ],
    });
  }

  if (path === "/api/source" && method === "POST") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Not connected", 401);
    const body: any = await req.json().catch(() => ({}));
    const value = String(body.source ?? "");
    if (!["coros", "strava", "both"].includes(value)) return fail(`sumber tidak dikenal: ${value}`);
    await store.setSource(env.DB, userId, value as store.Source);
    return json({ ok: true, active: value });
  }

  // --- baca data ---
  if (path === "/api/stored" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ rows: [], total_cached: 0, total_view: 0, source: "coros", counts: { coros: 0, strava: 0 } });
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));
    const active = await store.getSource(env.DB, userId);
    const [counts, rows] = await Promise.all([
      store.countsBySource(env.DB, userId),
      store.viewActivities(env.DB, userId, active),
    ]);
    return json({
      rows: rows.slice(0, limit),
      total_cached: counts.coros + counts.strava,
      total_view: rows.length,
      source: active,
      counts,
    });
  }

  if (path === "/api/recap/activities" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Sign in and connect COROS to choose an activity", 401);
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 300)));
    const rows = await store.viewActivities(env.DB, userId, "coros");
    return json({ rows: rows.filter(row => Boolean(row.label_id)).slice(0, limit) });
  }

  if (path === "/api/summary" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ days: 0, summary: emptySummary(), source: "coros" });
    const days = Math.min(730, Math.max(1, Number(url.searchParams.get("days") ?? 28)));
    const active = await store.getSource(env.DB, userId);
    const rows = await store.viewActivities(env.DB, userId, active);
    return json({ days, summary: summaryOf(rows, days), source: active });
  }

  if (path === "/api/runs" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ kind: "run", days: 28, summary: emptyRunsSummary(), weekly: [], rows: [] });
    const kind = url.searchParams.get("kind") ?? "run";
    const days = Math.min(730, Math.max(1, Number(url.searchParams.get("days") ?? 28)));
    const active = await store.getSource(env.DB, userId);
    const all = await store.viewActivities(env.DB, userId, active);
    const cutoff = daysAgo(days);
    const rows = all.filter((a) => kindMatch(kind, a.sport_type) && a.date >= cutoff);
    return json({ kind, days, ...runsSummary(rows), rows });
  }

  if (path === "/api/trends" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ granularity: "week", kind: "run", buckets: [] });
    const kind = url.searchParams.get("kind") ?? "run";
    const granularity = url.searchParams.get("granularity") ?? "week";
    const periods = Math.min(60, Math.max(1, Number(url.searchParams.get("periods") ?? 12)));
    const active = await store.getSource(env.DB, userId);
    const rows = await store.viewActivities(env.DB, userId, active);
    return json({ granularity, kind, buckets: trendsOf(rows, kind, granularity, periods) });
  }

  if (path === "/api/wellness" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Not connected", 401);
    const token = await ensureCorosToken(env, userId);
    const client = new McpClient(env.MCP_URL, `Bearer ${token.access_token}`);
    const errors: string[] = [];

    const grab = async (tool: string, args: Record<string, unknown>) => {
      try {
        return await client.callTool(tool, args);
      } catch (err) {
        errors.push(`${tool}: ${(err as Error).message}`);
        return null;
      }
    };

    const [dailyText, sleepText, hrvText, rhrText, fitnessText, recoveryText, loadText, stressText] =
      await Promise.all([
        grab("queryDailyHealthData", { days: 14 }),
        grab("querySleepOverview", { days: 14 }),
        grab("querySleepHrv", { days: 7 }),
        grab("queryRestingHeartRate", { days: 14 }),
        grab("queryFitnessAssessmentOverview", {}),
        grab("queryRecoveryStatus", {}),
        grab("queryTrainingLoadAssessment", { days: 14 }),
        grab("queryStressLevel", { days: 7 }),
      ]);

    return json({
      daily: dailyText ? health.dailyHealth(dailyText) : {},
      sleep: sleepText ? health.sleepOverview(sleepText) : [],
      hrv: hrvText ? health.sleepHrv(hrvText) : [],
      rhr: rhrText ? health.dailyHr(rhrText) : [],
      fitness: fitnessText ? health.fitness(fitnessText) : {},
      recovery: recoveryText ? health.recovery(recoveryText) : {},
      load: loadText ? health.trainingLoad(loadText) : [],
      stress: stressText ? health.stress(stressText) : [],
      errors,
    });
  }

  if (path === "/api/recommendations" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return json({ goal: "aerobic", sessions: [], assessment: [], rules: [], metrics: {} });
    const goal = url.searchParams.get("goal") ?? "aerobic";
    const active = await store.getSource(env.DB, userId);
    const rows = await store.viewActivities(env.DB, userId, active);
    const stats = plan.statsFrom(rows);

    let fitness: Record<string, unknown> = {};
    let recovery: Record<string, unknown> = {};
    try {
      const token = await ensureCorosToken(env, userId);
      const client = new McpClient(env.MCP_URL, `Bearer ${token.access_token}`);
      const [fitnessText, recoveryText] = await Promise.allSettled([
        client.callTool("queryFitnessAssessmentOverview", {}),
        client.callTool("queryRecoveryStatus", {}),
      ]);
      if (fitnessText.status === "fulfilled") fitness = health.fitness(fitnessText.value);
      if (recoveryText.status === "fulfilled") recovery = health.recovery(recoveryText.value);
    } catch {
      // tanpa token COROS tetap bisa memberi rekomendasi dari cache aktivitas
    }
    return json(plan.recommend(goal, stats, fitness, recovery));
  }

  if (path === "/api/activity/track" && method === "GET") {
    const userId = await requireUser(req, env);
    if (!userId) return fail("Not connected", 401);
    const labelId = url.searchParams.get("label_id") ?? "";
    const source = url.searchParams.get("source") ?? "coros";
    if (!labelId) return fail("label_id wajib diisi");

    const cached = await store.getTrack(env.DB, userId, source, labelId);
    if (cached) return json(cached);

    const stravaToken = async () => {
      try {
        return await ensureStravaToken(env, userId);
      } catch {
        return null;
      }
    };

    // 1) aktivitas Strava: ambil stream langsung
    if (source === "strava" && labelId.startsWith("strava-")) {
      const token = await stravaToken();
      if (!token) {
        return json({ available: false, reason: "Strava is not connected, so the route cannot be loaded." });
      }
      const track = await strava.fetchStreams(token.access_token, labelId.slice("strava-".length));
      if (!track) return json({ available: false, reason: "Strava did not save GPS data for this activity." });
      await store.saveTrack(env.DB, userId, "strava", labelId, track);
      return json(track);
    }

    // 2) aktivitas COROS: MCP tidak memberi koordinat, coba padanan Strava di tanggal yang sama
    const row = await store.getActivity(env.DB, userId, source, labelId);
    const match = row ? await store.findStravaTwin(env.DB, userId, row.date, row.distance_km) : null;
    if (match && match.label_id !== labelId) {
      const token = await stravaToken();
      if (token) {
        const track = await strava.fetchStreams(
          token.access_token,
          match.label_id.slice("strava-".length),
        );
        if (track) {
          await store.saveTrack(env.DB, userId, source, labelId, track);
          return json({ ...track, matched_from: "strava", matched_label: match.label_id });
        }
      }
    }

    return json({
      available: false,
      reason:
        "COROS does not provide GPS data through MCP. Connect Strava to load this activity route from there.",
    });
  }

  if (path === "/api/route/analyse" && method === "POST") {
    const body: any = await req.json().catch(() => ({}));
    const points = route.pointsFromArray(body?.points);
    if (points.length < 2) return fail("At least 2 route points are required");
    if (points.length > 20000) return fail("Terlalu banyak titik (maks 20.000)");
    const analysis = route.analyse(points);
    const plan = route.strategy(
      analysis,
      body?.target_sec ? Number(body.target_sec) : undefined,
      body?.target_pace ? Number(body.target_pace) : undefined,
    );
    return json({ route: analysis, strategy: plan });
  }

  return fail(`rute tidak dikenal: ${method} ${path}`, 404);
}

// ---------- agregasi ----------

type WeekBucket = { week: string; runs: number; km: number; seconds: number };

function emptySummary() {
  return {
    total_runs: 0,
    total_km: 0,
    total_seconds: 0,
    avg_pace_sec: 0,
    avg_hr: 0,
    weeks: [] as WeekBucket[],
  };
}

function emptyRunsSummary() {
  return {
    runs: 0,
    km: 0,
    total_seconds: 0,
    avg_pace_sec: 0,
    avg_hr: 0,
    longest_km: 0,
    total_gain_m: 0,
    sessions_with_elevation: 0,
  };
}

function summaryOf(rows: store.Activity[], days: number) {
  const cutoff = daysAgo(days);
  const recent = rows.filter((a) => a.date >= cutoff);
  const out = emptySummary();
  out.total_runs = recent.length;
  out.total_km = recent.reduce((s, a) => s + a.distance_km, 0);
  out.total_seconds = recent.reduce((s, a) => s + a.duration_sec, 0);
  const paces = recent.map((a) => a.pace_sec_per_km).filter((p) => p > 0);
  if (paces.length) out.avg_pace_sec = paces.reduce((s, p) => s + p, 0) / paces.length;
  const hrs = recent.map((a) => a.avg_hr).filter((h): h is number => h != null);
  if (hrs.length) out.avg_hr = hrs.reduce((s, h) => s + h, 0) / hrs.length;
  const weeks = new Map<string, { week: string; runs: number; km: number; seconds: number }>();
  for (const a of recent) {
    const key = weekKey(a.date);
    const bucket = weeks.get(key) ?? { week: key, runs: 0, km: 0, seconds: 0 };
    bucket.runs += 1;
    bucket.km += a.distance_km;
    bucket.seconds += a.duration_sec;
    weeks.set(key, bucket);
  }
  out.weeks = [...weeks.values()].sort((a, b) => (a.week < b.week ? -1 : 1));
  return out;
}

function runsSummary(rows: store.Activity[]) {
  const summary = emptyRunsSummary();
  summary.runs = rows.length;
  summary.km = rows.reduce((s, a) => s + a.distance_km, 0);
  summary.total_seconds = rows.reduce((s, a) => s + a.duration_sec, 0);
  const paces = rows.map((a) => a.pace_sec_per_km).filter((p) => p > 0);
  if (paces.length) summary.avg_pace_sec = paces.reduce((s, p) => s + p, 0) / paces.length;
  const hrs = rows.map((a) => a.avg_hr).filter((h): h is number => h != null);
  if (hrs.length) summary.avg_hr = hrs.reduce((s, h) => s + h, 0) / hrs.length;
  for (const a of rows) {
    summary.longest_km = Math.max(summary.longest_km, a.distance_km);
    if (a.gain_m != null) {
      summary.total_gain_m += a.gain_m;
      summary.sessions_with_elevation += 1;
    }
  }
  const weekly = new Map<string, { week: string; runs: number; km: number; seconds: number }>();
  for (const a of rows) {
    const key = weekKey(a.date);
    const b = weekly.get(key) ?? { week: key, runs: 0, km: 0, seconds: 0 };
    b.runs += 1;
    b.km += a.distance_km;
    b.seconds += a.duration_sec;
    weekly.set(key, b);
  }
  return { summary, weekly: [...weekly.values()].sort((a, b) => (a.week < b.week ? -1 : 1)) };
}

function trendsOf(rows: store.Activity[], kind: string, granularity: string, periods: number) {
  const buckets = new Map<
    string,
    { key: string; runs: number; km: number; seconds: number; paceSum: number; paceN: number; hrSum: number; gain: number }
  >();
  for (const a of rows.filter((r) => kindMatch(kind, r.sport_type))) {
    const key =
      granularity === "day"
        ? a.date
        : granularity === "month"
          ? a.date.slice(0, 7)
          : granularity === "year"
            ? a.date.slice(0, 4)
            : weekKey(a.date);
    const b = buckets.get(key) ?? {
      key,
      runs: 0,
      km: 0,
      seconds: 0,
      paceSum: 0,
      paceN: 0,
      hrSum: 0,
      gain: 0,
    };
    b.runs += 1;
    b.km += a.distance_km;
    b.seconds += a.duration_sec;
    if (a.pace_sec_per_km > 0) {
      b.paceSum += a.pace_sec_per_km;
      b.paceN += 1;
    }
    if (a.avg_hr != null) b.hrSum += a.avg_hr;
    b.gain += a.gain_m ?? 0;
    buckets.set(key, b);
  }
  const list = [...buckets.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((b) => ({
      key: b.key,
      runs: b.runs,
      km: b.km,
      seconds: b.seconds,
      avg_pace_sec: b.paceN > 0 ? b.paceSum / b.paceN : 0,
      avg_hr: b.runs > 0 ? b.hrSum / b.runs : 0,
      gain_m: b.gain,
    }));
  return list.length > periods ? list.slice(list.length - periods) : list;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
      return await handle(req, env);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("api error", message);
      return fail(message, 502);
    }
  },
};
