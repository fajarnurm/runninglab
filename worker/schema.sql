-- Skema D1 untuk Fajar's Running Lab (multi-user)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

-- Sesi login dashboard: token bearer disimpan di localStorage klien.
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Token OAuth per user per provider (coros / strava).
CREATE TABLE IF NOT EXISTS tokens (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER NOT NULL DEFAULT 0,
  client_id TEXT,
  meta TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, provider)
);

-- Login COROS yang sedang berjalan (PKCE + sesi CLI).
CREATE TABLE IF NOT EXISTS pending_logins (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Cache aktivitas, satu baris per sumber per aktivitas.
CREATE TABLE IF NOT EXISTS activities (
  user_id TEXT NOT NULL,
  source TEXT NOT NULL,
  label_id TEXT NOT NULL,
  sport_type INTEGER NOT NULL,
  date TEXT NOT NULL,
  sport TEXT NOT NULL,
  distance_km REAL NOT NULL,
  duration_sec INTEGER NOT NULL,
  pace_sec_per_km REAL NOT NULL,
  avg_hr INTEGER,
  calories INTEGER,
  gain_m INTEGER,
  loss_m INTEGER,
  elev_checked INTEGER NOT NULL DEFAULT 0,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (user_id, source, label_id)
);
CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities(user_id, date DESC);

-- Preferensi per user.
CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Cache jalur GPS per aktivitas (khusus sumber yang menyediakan koordinat).
CREATE TABLE IF NOT EXISTS tracks (
  user_id TEXT NOT NULL,
  source TEXT NOT NULL,
  label_id TEXT NOT NULL,
  points TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (user_id, source, label_id)
);

-- Club dan keanggotaan (opt-in): papan skor dihitung dari aktivitas masing-masing anggota.
CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS club_members (
  club_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (club_id, user_id)
);
