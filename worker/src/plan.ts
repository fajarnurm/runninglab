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
    `7 hari terakhir: ${s.runs_7d} sesi / ${s.km_7d.toFixed(1)} km. 28 hari: ${s.runs_28d} sesi / ${s.km_28d.toFixed(1)} km (rata-rata ${weeklyAvg.toFixed(1)} km/minggu).`,
  );
  if (s.longest_km > 0) {
    notes.push(`Lari terpanjang 28 hari terakhir: ${s.longest_km.toFixed(1)} km.`);
  }
  if (s.trail_km_28d > 0) {
    notes.push(
      `Porsi trail: ${s.trail_km_28d.toFixed(1)} km (${((s.trail_km_28d / Math.max(0.1, s.km_28d)) * 100).toFixed(0)}% dari volume 28 hari).`,
    );
  } else {
    notes.push("Belum ada sesi trail pada 28 hari terakhir, latihan trail akan dimulai dari dasar.");
  }
  if (Math.abs(ramp) >= 25) {
    notes.push(
      `Volume mingguan berubah ${ramp >= 0 ? "+" : ""}${ramp.toFixed(0)}% dibanding minggu sebelumnya (ideal < 10%).`,
    );
  }
  if (recoveryPct < 70) {
    notes.push(
      `Recovery COROS ${recoveryPct.toFixed(0)}%, kurangi intensitas 1-2 hari ini, utamakan easy run.`,
    );
  }

  let sessions: Session[];
  if (goal === "vo2max") {
    sessions = [
      session(
        "Selasa",
        "Interval VO2max 4×3 menit",
        "kualitas",
        "Menaikkan VO2max & kapasitas paru; durasi tiap rep 3-5 menit adalah jendela terbaik.",
        `Warm-up 15 menit easy (${fmPace(easy)}), lalu 4×(3 menit @ ${fmPace(p5k)} + 2 menit jog), cool-down 10 menit.`,
        `Rep di pace ${fmPace(p5k)} (≈95-100% vVO2max), HR zona 5`,
      ),
      session(
        "Kamis",
        "Threshold cruise 3×8 menit",
        "kualitas",
        "Menaikkan ambang laktat supaya pace lari terasa lebih ringan.",
        `Warm-up 10 menit, 3×(8 menit @ ${fmPace(threshold)} + 2 menit jog), cool-down 10 menit.`,
        `Pace ${fmPace(threshold)} (ambang), HR zona 4, napas masih bisa 1 kalimat pendek`,
      ),
      session(
        "Sabtu",
        "Long run aerobik progresif",
        "endurance",
        "Membangun basis aerobik + efisiensi bahan bakar.",
        `${mmss(Math.min(7200, Math.max(8, s.longest_km) * 0.85 * easy))} easy, 10 menit terakhir naik ke pace ${fmPace(easy * 0.92)}.`,
        `Zona 2 (${fmPace(easy)}), HR di bawah ${Math.round(s.avg_hr_28d + 5)} bpm`,
      ),
      session(
        "Minggu",
        "Easy shakeout 30-40 menit",
        "mudah",
        "Pemulihan aktif, bukan latihan.",
        `30-40 menit @ ${fmPace(easy * 1.05)} tanpa lihat pace terlalu sering.`,
        "Zona 1-2, HR rendah",
      ),
    ];
  } else if (goal === "trail") {
    const realWeeklyVert = s.vert_sessions >= 3 ? (s.total_gain_28d / 4) * 1.12 : weeklyAvg * 45;
    const vertTarget = Math.round(realWeeklyVert);
    sessions = [
      session(
        "Selasa",
        "Hill repeats 8×90 detik",
        "kekuatan",
        "Melatih tanjakan (grade 6-10%) & kekuatan tungkai untuk trail.",
        "Warm-up 15 menit, 8×(90 detik naik + jog turun), cool-down 10 menit. Total elevasi ±400-600 m.",
        "Effort RPE 8 di tanjakan, HR zona 4-5",
      ),
      session(
        "Kamis",
        "Aerobic base 60 menit",
        "endurance",
        "Menambah kapasitas aerobik tanpa mengorbankan recovery untuk long run.",
        `60 menit @ ${fmPace(easy)} di jalan datar/rolling.`,
        "Zona 2, HR stabil",
      ),
      session(
        "Sabtu",
        "Long trail run (spesifik race)",
        "endurance",
        `Simulasi race: target elevasi ±${vertTarget} m (≈45 m/km), permukaan campur.`,
        `Jarak ${Math.max(12, s.longest_km * 1.05).toFixed(1)}-${Math.max(16, s.longest_km * 1.35).toFixed(1)} km, elevasi ±${vertTarget} m. Power-hike tanjakan >12%, makan 60 g karbo/jam.`,
        `Pace trail ${fmPace(easy * 1.1)} (menyesuaikan medan), HR boleh naik ke zona 3`,
      ),
      session(
        "Minggu",
        "Downhill technique + easy",
        "teknik",
        "Latihan turunan: langkah pendek, frekuensi tinggi, lutut lentur, hemat waktu tanpa cedera.",
        `45 menit @ ${fmPace(easy)}, 6×2 menit turunan grade >5%.`,
        "RPE 6, jangan sprint",
      ),
    ];
  } else if (goal === "threshold") {
    sessions = [
      session(
        "Selasa",
        "Tempo run 20 menit",
        "kualitas",
        "Menaikkan ambang laktat; fondasi untuk race 5K-21K.",
        `Warm-up 10 menit, 20 menit kontinu @ ${fmPace(threshold)}, cool-down 10 menit.`,
        `Pace ${fmPace(threshold)}, HR zona 4`,
      ),
      session(
        "Kamis",
        "Interval 5×1000 m",
        "kualitas",
        "Kecepatan spesifik 5K-10K.",
        `5×1000 m @ ${fmPace(p5k * 0.98)} dengan jog 2 menit. Warm-up 15 menit.`,
        "Pace 5K, konsisten tiap rep",
      ),
      session(
        "Sabtu",
        "Long run 90 menit",
        "endurance",
        "Daya tahan aerobik.",
        `90 menit @ ${fmPace(easy)} (atau ${((90 * 60) / easy).toFixed(1)} km).`,
        "Zona 2",
      ),
    ];
  } else {
    sessions = [
      session(
        "Senin",
        "Easy run 40 menit",
        "mudah",
        "Membangun dasar aerobik tanpa beban.",
        `40 menit @ ${fmPace(easy)}, langkah rileks.`,
        "Zona 2, HR rendah",
      ),
      session(
        "Rabu",
        "Easy + strides 6×20 detik",
        "mudah",
        "Menjaga neuromuskular tetap tajam.",
        `35 menit easy + 6×20 detik strides @ pace ${fmPace(p5k * 1.1)}.`,
        "Strides cepat tapi relaks",
      ),
      session(
        "Sabtu",
        "Long run aerobik",
        "endurance",
        "Basis aerobik: kunci untuk VO2max & trail.",
        `${Math.max(8, s.longest_km * 1.1).toFixed(1)} km @ ${fmPace(easy)} (naik bertahap 10% tiap minggu).`,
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
          ? "Ambang laktat & kecepatan"
          : "Basis aerobik";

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
      "80% volume di zona 2 (easy), 20% intensitas.",
      "Kenaikan volume maksimal 10% per minggu; setiap 4 minggu turunkan 30% (deload).",
      "Kalau recovery COROS < 60% atau HRV di bawah baseline, ganti sesi kualitas jadi easy.",
      "Sleep < 7 jam dua malam berturut-turut: batalkan interval, pindah ke minggu berikutnya.",
    ],
  };
}
