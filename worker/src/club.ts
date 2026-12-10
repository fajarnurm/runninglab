// Papan skor club: agregasi aktivitas anggota per minggu.
export type MemberRow = {
  date: string;
  sport_type: number;
  distance_km: number;
  pace_sec_per_km: number;
  gain_m: number | null;
  display_name: string;
};

export type LeaderRow = {
  rank: number;
  athlete: string;
  distance_km: number;
  runs: number;
  longest_km: number;
  avg_pace_sec: number;
  elev_gain_m: number;
};

const pad = (n: number) => String(n).padStart(2, "0");

export function ymd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Senin 00:00 UTC dari minggu yang memuat tanggal tersebut. */
export function weekStart(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dayNum);
  return d;
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

const isRun = (code: number): boolean => code === 100 || code === 101 || code === 102;

/** Agregasi baris aktivitas (sudah terfilter anggota club) menjadi peringkat. */
export function buildLeaderboard(
  rows: MemberRow[],
  start: string,
  endExclusive: string,
): LeaderRow[] {
  const acc = new Map<
    string,
    { athlete: string; km: number; runs: number; longest: number; paceWeighted: number; gain: number }
  >();

  for (const r of rows) {
    if (r.date < start || r.date >= endExclusive) continue;
    if (!isRun(r.sport_type)) continue;
    const key = r.display_name.trim() || "Tanpa nama";
    const cur =
      acc.get(key) ?? { athlete: key, km: 0, runs: 0, longest: 0, paceWeighted: 0, gain: 0 };
    cur.km += r.distance_km;
    cur.runs += 1;
    cur.longest = Math.max(cur.longest, r.distance_km);
    if (r.pace_sec_per_km > 0) cur.paceWeighted += r.pace_sec_per_km * r.distance_km;
    cur.gain += r.gain_m ?? 0;
    acc.set(key, cur);
  }

  const list = [...acc.values()]
    .map((a) => ({
      athlete: a.athlete,
      distance_km: Math.round(a.km * 10) / 10,
      runs: a.runs,
      longest_km: Math.round(a.longest * 10) / 10,
      avg_pace_sec: a.km > 0 ? Math.round(a.paceWeighted / a.km) : 0,
      elev_gain_m: Math.round(a.gain),
    }))
    .sort((x, y) => y.distance_km - x.distance_km);

  return list.map((r, i) => ({ rank: i + 1, ...r }));
}
