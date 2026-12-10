// Akses D1: sesi login, token per user, cache aktivitas, preferensi.

export type Provider = "coros" | "strava";
export type Source = "coros" | "strava" | "both";

export type Activity = {
  user_id: string;
  source: string;
  label_id: string;
  sport_type: number;
  date: string;
  sport: string;
  distance_km: number;
  duration_sec: number;
  pace_sec_per_km: number;
  avg_hr: number | null;
  calories: number | null;
  gain_m: number | null;
  loss_m: number | null;
  elev_checked: number;
  synced_at: string;
};

const nowSec = () => Math.floor(Date.now() / 1000);
const nowIso = () => new Date().toISOString();

export async function createUserWithSession(db: D1Database): Promise<{ userId: string; token: string }> {
  const userId = crypto.randomUUID();
  const token = crypto.randomUUID().replace(/-/g, "");
  await db.batch([
    db.prepare("INSERT INTO users (id, created_at) VALUES (?, ?)").bind(userId, nowIso()),
    db
      .prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(token, userId, nowIso(), nowSec() + 60 * 60 * 24 * 180),
  ]);
  return { userId, token };
}

export async function userFromSession(db: D1Database, token: string): Promise<string | null> {
  if (!token) return null;
  const row = await db
    .prepare("SELECT user_id, expires_at FROM sessions WHERE token = ?")
    .bind(token)
    .first<{ user_id: string; expires_at: number }>();
  if (!row) return null;
  if (row.expires_at < nowSec()) return null;
  return row.user_id;
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
}

export async function saveToken(
  db: D1Database,
  userId: string,
  provider: Provider,
  token: {
    access_token: string;
    refresh_token?: string;
    expires_at: number;
    client_id?: string;
    meta?: unknown;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO tokens (user_id, provider, access_token, refresh_token, expires_at, client_id, meta, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, provider) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         client_id = excluded.client_id,
         meta = excluded.meta,
         updated_at = excluded.updated_at`,
    )
    .bind(
      userId,
      provider,
      token.access_token,
      token.refresh_token ?? null,
      token.expires_at,
      token.client_id ?? null,
      token.meta ? JSON.stringify(token.meta) : null,
      nowIso(),
    )
    .run();
}

export async function getToken(
  db: D1Database,
  userId: string,
  provider: Provider,
): Promise<
  | {
      access_token: string;
      refresh_token: string | null;
      expires_at: number;
      client_id: string | null;
      meta: any;
    }
  | null
> {
  const row = await db
    .prepare(
      "SELECT access_token, refresh_token, expires_at, client_id, meta FROM tokens WHERE user_id = ? AND provider = ?",
    )
    .bind(userId, provider)
    .first<any>();
  if (!row) return null;
  return {
    access_token: row.access_token,
    refresh_token: row.refresh_token,
    expires_at: row.expires_at,
    client_id: row.client_id,
    meta: row.meta ? JSON.parse(row.meta) : null,
  };
}

export async function deleteToken(db: D1Database, userId: string, provider: Provider): Promise<void> {
  await db.prepare("DELETE FROM tokens WHERE user_id = ? AND provider = ?").bind(userId, provider).run();
}

export async function savePending(
  db: D1Database,
  state: string,
  userId: string,
  provider: Provider,
  payload: unknown,
): Promise<void> {
  await db
    .prepare("INSERT OR REPLACE INTO pending_logins (state, user_id, provider, payload, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(state, userId, provider, JSON.stringify(payload), nowSec())
    .run();
}

export async function loadPending(
  db: D1Database,
  state: string,
): Promise<{ user_id: string; provider: string; payload: any } | null> {
  const row = await db
    .prepare("SELECT user_id, provider, payload FROM pending_logins WHERE state = ?")
    .bind(state)
    .first<{ user_id: string; provider: string; payload: string }>();
  if (!row) return null;
  return { user_id: row.user_id, provider: row.provider, payload: JSON.parse(row.payload) };
}

export async function dropPending(db: D1Database, state: string): Promise<void> {
  await db.prepare("DELETE FROM pending_logins WHERE state = ?").bind(state).run();
}

export async function upsertActivities(db: D1Database, rows: Activity[]): Promise<number> {
  if (rows.length === 0) return 0;
  const stmt = db.prepare(
    `INSERT INTO activities
      (user_id, source, label_id, sport_type, date, sport, distance_km, duration_sec,
       pace_sec_per_km, avg_hr, calories, gain_m, loss_m, elev_checked, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, source, label_id) DO UPDATE SET
       sport_type = excluded.sport_type,
       date = excluded.date,
       sport = excluded.sport,
       distance_km = excluded.distance_km,
       duration_sec = excluded.duration_sec,
       pace_sec_per_km = excluded.pace_sec_per_km,
       avg_hr = excluded.avg_hr,
       calories = excluded.calories,
       gain_m = COALESCE(excluded.gain_m, activities.gain_m),
       loss_m = COALESCE(excluded.loss_m, activities.loss_m),
       elev_checked = MAX(excluded.elev_checked, activities.elev_checked),
       synced_at = excluded.synced_at`,
  );
  const batch = rows.map((r) =>
    stmt.bind(
      r.user_id,
      r.source,
      r.label_id,
      r.sport_type,
      r.date,
      r.sport,
      r.distance_km,
      r.duration_sec,
      r.pace_sec_per_km,
      r.avg_hr,
      r.calories,
      r.gain_m,
      r.loss_m,
      r.elev_checked,
      r.synced_at,
    ),
  );
  // D1 membatasi jumlah pernyataan per batch; kirim bertahap.
  let saved = 0;
  for (let i = 0; i < batch.length; i += 50) {
    await db.batch(batch.slice(i, i + 50));
    saved += Math.min(50, batch.length - i);
  }
  return saved;
}

export async function countsBySource(db: D1Database, userId: string): Promise<{ coros: number; strava: number }> {
  const { results } = await db
    .prepare("SELECT source, COUNT(*) AS n FROM activities WHERE user_id = ? GROUP BY source")
    .bind(userId)
    .all<{ source: string; n: number }>();
  const counts = { coros: 0, strava: 0 };
  for (const row of results ?? []) {
    if (row.source === "coros") counts.coros = row.n;
    if (row.source === "strava") counts.strava = row.n;
  }
  return counts;
}

export async function getSource(db: D1Database, userId: string): Promise<Source> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'source'")
    .bind(userId)
    .first<{ value: string }>();
  const value = row?.value;
  // Bawaan "both": anggota yang hanya punya Strava tetap melihat datanya
  if (value === "coros" || value === "strava" || value === "both") return value;
  return "both";
}

export async function setSource(db: D1Database, userId: string, source: Source): Promise<void> {
  await db
    .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'source', ?)")
    .bind(userId, source)
    .run();
}

/** Aktivitas menurut pilihan sumber; "both" menggabung tanpa dobel (COROS diutamakan). */
export async function viewActivities(db: D1Database, userId: string, source: Source): Promise<Activity[]> {
  const sql =
    source === "both"
      ? "SELECT * FROM activities WHERE user_id = ? ORDER BY source ASC, date DESC"
      : "SELECT * FROM activities WHERE user_id = ? AND source = ? ORDER BY date DESC";
  const stmt = source === "both" ? db.prepare(sql).bind(userId) : db.prepare(sql).bind(userId, source);
  const { results } = await stmt.all<Activity>();
  const rows = (results ?? []) as Activity[];
  if (source !== "both") return rows;
  const seen = new Set<string>();
  const merged: Activity[] = [];
  for (const row of rows) {
    const key = `${row.date}|${Math.round(row.distance_km * 10)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }
  return merged.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

// ---------- cache jalur GPS ----------

export async function getTrack(
  db: D1Database,
  userId: string,
  source: string,
  labelId: string,
): Promise<unknown | null> {
  const row = await db
    .prepare("SELECT points FROM tracks WHERE user_id = ? AND source = ? AND label_id = ?")
    .bind(userId, source, labelId)
    .first<{ points: string }>();
  if (!row?.points) return null;
  try {
    return JSON.parse(row.points);
  } catch {
    return null;
  }
}

export async function saveTrack(
  db: D1Database,
  userId: string,
  source: string,
  labelId: string,
  payload: unknown,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO tracks (user_id, source, label_id, points, fetched_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(user_id, source, label_id) DO UPDATE SET points = excluded.points, fetched_at = excluded.fetched_at",
    )
    .bind(userId, source, labelId, JSON.stringify(payload), new Date().toISOString())
    .run();
}

export async function getActivity(
  db: D1Database,
  userId: string,
  source: string,
  labelId: string,
): Promise<Activity | null> {
  const row = await db
    .prepare("SELECT * FROM activities WHERE user_id = ? AND source = ? AND label_id = ?")
    .bind(userId, source, labelId)
    .first<Activity>();
  return row ?? null;
}

/** Cari aktivitas Strava dengan tanggal sama dan jarak berdekatan (padanan sesi COROS). */
export async function findStravaTwin(
  db: D1Database,
  userId: string,
  date: string,
  distanceKm: number,
): Promise<Activity | null> {
  const row = await db
    .prepare(
      "SELECT * FROM activities WHERE user_id = ? AND source = 'strava' AND date = ? AND ABS(distance_km - ?) < 0.8 LIMIT 1",
    )
    .bind(userId, date, distanceKm)
    .first<Activity>();
  return row ?? null;
}
