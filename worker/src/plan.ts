// Rekomendasi menu latihan berbasis data lari pengguna (port dari backend Rust).
import type { Activity } from "./store";

export type Stats = {
  runs_7d: number;
  km_7d: number;
  runs_28d: number;
  km_28d: number;
  longest_km: number;
  trail_km_28d: number;
  avg_pace_28d: number;
  avg_hr_28d: number;
  total_gain_28d: number;
  trail_gain_28d: number;
  vert_sessions: number;
  weeks: Array<[string, number]>;
};

type Session = {
  day: string;
  title: string;
  type: string;
  purpose: string;
  structure: string;
  target: string;
};

const isRun = (code: number) => code === 100 || code === 101 || code === 102;

const fmPace = (sec: number): string => {
  if (!(sec > 0)) return "–";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

const mmss = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m} menit ${String(s).padStart(2, "0")} detik`;
};

const daysAgo = (days: number) => {
  const d = new Date(Date.now() - days * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${target.getUTCFullYear()}W${String(week).padStart(2, "0")}`;
}

export function statsFrom(rows: Activity[]): Stats {
  const cutoff7 = daysAgo(7);
  const cutoff28 = daysAgo(28);
  const s: Stats = {
    runs_7d: 0,
    km_7d: 0,
    runs_28d: 0,
    km_28d: 0,
    longest_km: 0,
    trail_km_28d: 0,
    avg_pace_28d: 0,
    avg_hr_28d: 0,
    total_gain_28d: 0,
    trail_gain_28d: 0,
    vert_sessions: 0,
    weeks: [],
  };
  let paceSum = 0;
  let paceN = 0;
  let hrSum = 0;
  let hrN = 0;
  const weekly = new Map<string, number>();

  for (const a of rows) {
    if (!isRun(a.sport_type)) continue;
    if (a.date >= cutoff7) {
      s.runs_7d += 1;
      s.km_7d += a.distance_km;
    }
    if (a.date >= cutoff28) {
      s.runs_28d += 1;
      s.km_28d += a.distance_km;
      s.longest_km = Math.max(s.longest_km, a.distance_km);
      if (a.sport_type === 102) {
        s.trail_km_28d += a.distance_km;
        s.trail_gain_28d += a.gain_m ?? 0;
      }
      if (a.gain_m != null) {
        s.total_gain_28d += a.gain_m;
        s.vert_sessions += 1;
      }
      if (a.pace_sec_per_km > 0) {
        paceSum += a.pace_sec_per_km;
        paceN += 1;
      }
      if (a.avg_hr != null) {
        hrSum += a.avg_hr;
        hrN += 1;
      }
      const key = weekKey(a.date);
      weekly.set(key, (weekly.get(key) ?? 0) + a.distance_km);
    }
  }
  if (paceN > 0) s.avg_pace_28d = paceSum / paceN;
  if (hrN > 0) s.avg_hr_28d = hrSum / hrN;
  s.weeks = [...weekly.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return s;
}

const session = (
  day: string,
  title: string,
  type: string,
  purpose: string,
  structure: string,
  target: string,
): Session => ({ day, title, type, purpose, structure, target });

export function recommend(
  goal: string,
  s: Stats,
  fitness: Record<string, any>,
  recovery: Record<string, any>,
) {
  const vo2max = Number(fitness.vo2max ?? 0);
  const threshold =
    Number(fitness.threshold_pace_sec ?? 0) > 0
      ? Number(fitness.threshold_pace_sec)
      : s.avg_pace_28d > 0
        ? s.avg_pace_28d * 0.92
        : 420;
  const p5kRaw = Number(fitness.predict_5k_sec ?? 0) / 5;
  const p5k = p5kRaw > 0 ? p5kRaw : threshold * 0.93;
  const easy = Math.max(threshold * 1.28, p5k * 1.45);
  const recoveryPct = Number(recovery.recovery_pct ?? 100);

  const weeklyAvg =
    s.weeks.length === 0 ? s.km_28d / 4 : s.weeks.reduce((sum, [, km]) => sum + km, 0) / s.weeks.length;
  const prev21 = (s.km_28d - s.km_7d) / 3;
  const ramp = prev21 > 0.5 ? ((s.km_7d - prev21) / prev21) * 100 : 0;

  const notes: string[] = [];
  notes.push(
    `Last 7 days: ${s.runs_7d} sessions / ${s.km_7d.toFixed(1)} km. Last 28 days: ${s.runs_28d} sessions / ${s.km_28d.toFixed(1)} km (average ${weeklyAvg.toFixed(1)} km/week).`,
  );
  if (s.longest_km > 0) {
    notes.push(`Longest run in the last 28 days: ${s.longest_km.toFixed(1)} km.`);
  }
  if (s.trail_km_28d > 0) {
    notes.push(
      `Trail running: ${s.trail_km_28d.toFixed(1)} km (${((s.trail_km_28d / Math.max(0.1, s.km_28d)) * 100).toFixed(0)}% of your 28-day volume).`,
    );
  } else {
    notes.push("No trail sessions in the last 28 days. Trail training will start with the basics.");
  }
  if (Math.abs(ramp) >= 25) {
    notes.push(
      `Weekly volume changed ${ramp >= 0 ? "+" : ""}${ramp.toFixed(0)}% from the previous week (ideal < 10%).`,
    );
  }
  if (recoveryPct < 70) {
    notes.push(
      `COROS recovery is ${recoveryPct.toFixed(0)}%. Reduce intensity for 1–2 days and prioritize easy runs.`,
    );
  }

  let sessions: Session[];
  if (goal === "vo2max") {
    sessions = [
      session(
        "Tuesday",
        "VO2 max intervals 4×3 min",
        "quality",
        "Improve VO2 max and aerobic capacity; 3–5 minutes is an effective interval duration.",
        `Warm up for 15 min at an easy pace (${fmPace(easy)}), then do 4×(3 min @ ${fmPace(p5k)} + 2 min jogging), and cool down for 10 min.`,
        `Run each rep at ${fmPace(p5k)} (≈95–100% vVO2 max), heart rate Zone 5.`,
      ),
      session(
        "Thursday",
        "Threshold cruise 3×8 min",
        "quality",
        "Raise your lactate threshold so your running pace feels easier.",
        `Warm up for 10 min, then do 3×(8 min @ ${fmPace(threshold)} + 2 min jogging), and cool down for 10 min.`,
        `Pace ${fmPace(threshold)} (threshold), heart rate Zone 4; you should still be able to speak one short sentence.`,
      ),
      session(
        "Saturday",
        "Long run aerobik progresif",
        "endurance",
        "Membangun basis aerobik + efisiensi bahan bakar.",
        `${mmss(Math.min(7200, Math.max(8, s.longest_km) * 0.85 * easy))} at an easy pace, then increase to ${fmPace(easy * 0.92)} for the final 10 min.`,
        `Zone 2 (${fmPace(easy)}), heart rate below ${Math.round(s.avg_hr_28d + 5)} bpm.`,
      ),
      session(
        "Sunday",
        "Easy shakeout 30–40 min",
        "easy",
        "Active recovery, not a workout.",
        `Run for 30–40 min at ${fmPace(easy * 1.05)} without checking your pace too often.`,
        "Zona 1-2, HR rendah",
      ),
    ];
  } else if (goal === "trail") {
    const realWeeklyVert = s.vert_sessions >= 3 ? (s.total_gain_28d / 4) * 1.12 : weeklyAvg * 45;
    const vertTarget = Math.round(realWeeklyVert);
    sessions = [
      session(
        "Tuesday",
        "Hill repeats 8×90 detik",
        "strength",
        "Build hill strength for trail running on 6–10% grades.",
        "Warm up for 15 min, do 8×(90 sec uphill + jog downhill), then cool down for 10 min. Total elevation: about 400–600 m.",
        "RPE 8 uphill effort, heart rate Zone 4–5.",
      ),
      session(
        "Thursday",
        "Aerobic base 60 min",
        "endurance",
        "Build aerobic capacity while preserving recovery for the long run.",
        `Run for 60 min at ${fmPace(easy)} on flat or rolling terrain.`,
        "Zona 2, HR stabil",
      ),
      session(
        "Saturday",
        "Long trail run (race-specific)",
        "endurance",
        `Race simulation: target about ${vertTarget} m of elevation (≈45 m/km) on mixed terrain.`,
        `Distance ${Math.max(12, s.longest_km * 1.05).toFixed(1)}–${Math.max(16, s.longest_km * 1.35).toFixed(1)} km, elevation about ${vertTarget} m. Power-hike climbs over 12%; consume 60 g of carbs per hour.`,
        `Trail pace ${fmPace(easy * 1.1)} (adjust for terrain); heart rate can reach Zone 3.`,
      ),
      session(
        "Sunday",
        "Downhill technique + easy run",
        "technique",
        "Downhill practice: use short, quick steps and soft knees to move efficiently and avoid injury.",
        `Run for 45 min at ${fmPace(easy)}, including 6×2 min downhill on grades over 5%.`,
        "RPE 6, jangan sprint",
      ),
    ];
  } else if (goal === "threshold") {
    sessions = [
      session(
        "Tuesday",
        "Tempo run 20 min",
        "quality",
        "Raise your lactate threshold, a foundation for 5K–half-marathon races.",
        `Warm up for 10 min, run continuously for 20 min at ${fmPace(threshold)}, then cool down for 10 min.`,
        `Pace ${fmPace(threshold)}, heart rate Zone 4.`,
      ),
      session(
        "Thursday",
        "Interval 5×1000 m",
        "quality",
        "Build speed for 5K–10K races.",
        `Run 5×1000 m @ ${fmPace(p5k * 0.98)} with 2 min jogging recoveries. Warm up for 15 min.`,
        "5K pace, consistent on every rep",
      ),
      session(
        "Saturday",
        "Long run 90 min",
        "endurance",
        "Build aerobic endurance.",
        `Run for 90 min at ${fmPace(easy)} (about ${((90 * 60) / easy).toFixed(1)} km).`,
        "Zona 2",
      ),
    ];
  } else {
    sessions = [
      session(
        "Monday",
        "Easy run 40 min",
        "easy",
        "Build an aerobic base without adding too much training stress.",
        `Run for 40 min at ${fmPace(easy)} with relaxed strides.`,
        "Zona 2, HR rendah",
      ),
      session(
        "Wednesday",
        "Easy + strides 6×20 detik",
        "easy",
        "Keep your neuromuscular system sharp.",
        `Run easy for 35 min, then do 6×20 sec strides at ${fmPace(p5k * 1.1)} pace.`,
        "Strides cepat tapi relaks",
      ),
      session(
        "Saturday",
        "Long run aerobik",
        "endurance",
        "An aerobic base supports VO2 max and trail running.",
        `${Math.max(8, s.longest_km * 1.1).toFixed(1)} km @ ${fmPace(easy)} (increase gradually by 10% each week).`,
        "Zona 2, HR stabil",
      ),
    ];
  }

  const focus =
    goal === "vo2max"
      ? "VO2max"
      : goal === "trail"
        ? "Trail run / race prep"
        : goal === "threshold"
          ? "Lactate threshold and speed"
          : "Aerobic base";

  return {
    goal,
    focus,
    metrics: {
      vo2max,
      threshold_pace_sec: Math.round(threshold),
      predicted_5k_pace_sec: Math.round(p5k),
      easy_pace_sec: Math.round(easy),
      weekly_km_avg: Math.round(weeklyAvg * 10) / 10,
      ramp_pct: Math.round(ramp * 10) / 10,
      recovery_pct: recoveryPct,
    },
    assessment: notes,
    sessions,
    rules: [
      "Keep 80% of your volume easy in Zone 2 and 20% at higher intensity.",
      "Increase weekly volume by no more than 10%; reduce it by 30% every fourth week for a deload.",
      "If COROS recovery is below 60% or HRV is below baseline, replace quality sessions with easy running.",
      "If sleep is under 7 hours for two consecutive nights, skip intervals and move them to the following week.",
    ],
  };
}
