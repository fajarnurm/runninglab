// Analisis rute (GPX / daftar titik) dan strategi race.
export type TrackPoint = { lat: number; lon: number; ele: number; time: number | null };

export type Split = {
  km: number;
  distance_m: number;
  gain_m: number;
  loss_m: number;
  grade_pct: number;
};

export type Analysis = {
  distance_km: number;
  gain_m: number;
  loss_m: number;
  min_ele: number;
  max_ele: number;
  duration_sec: number;
  avg_pace_sec: number;
  profile: Array<[number, number]>;
  splits: Split[];
  climbs: Array<{ start_km: number; end_km: number; gain_m: number; avg_grade_pct: number }>;
  points: number;
};

function haversine(a: TrackPoint, b: TrackPoint): number {
  const R = 6371000;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const dlat = lat2 - lat1;
  const dlon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dlat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dlon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function analyse(points: TrackPoint[]): Analysis {
  let distance = 0;
  let gain = 0;
  let loss = 0;
  const splits: Split[] = [];
  const profile: Array<[number, number]> = [];
  let segDist = 0;
  let segGain = 0;
  let segLoss = 0;
  let nextKm = 1;
  let minEle = Number.POSITIVE_INFINITY;
  let maxEle = Number.NEGATIVE_INFINITY;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = haversine(a, b);
    if (d > 200) continue; // lompatan sinyal GPS
    const dEle = b.ele - a.ele;
    if (Math.abs(dEle) > 0.5) {
      if (dEle > 0) {
        gain += dEle;
        segGain += dEle;
      } else {
        loss += -dEle;
        segLoss += -dEle;
      }
    }
    distance += d;
    segDist += d;
    minEle = Math.min(minEle, b.ele);
    maxEle = Math.max(maxEle, b.ele);

    if (distance / 1000 >= nextKm) {
      splits.push({
        km: nextKm,
        distance_m: segDist,
        gain_m: segGain,
        loss_m: segLoss,
        grade_pct: segDist > 0 ? ((segGain - segLoss) / segDist) * 100 : 0,
      });
      nextKm += 1;
      segDist = 0;
      segGain = 0;
      segLoss = 0;
    }
  }
  if (segDist > 100) {
    splits.push({
      km: nextKm,
      distance_m: segDist,
      gain_m: segGain,
      loss_m: segLoss,
      grade_pct: segDist > 0 ? ((segGain - segLoss) / segDist) * 100 : 0,
    });
  }

  // profil untuk grafik, maksimal ~240 titik
  const step = Math.max(1, Math.floor(points.length / 240));
  let acc = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) acc += haversine(points[i - 1], points[i]);
    if (i % step === 0) profile.push([round2(acc / 1000), points[i].ele]);
  }

  // pendakian menerus >= 600 m dengan grade rata-rata >= 3%
  const climbs: Analysis["climbs"] = [];
  let runStart: number | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const d = haversine(points[i], points[i + 1]);
    const de = points[i + 1].ele - points[i].ele;
    const uphill = d > 0 && de / d > 0.03;
    if (uphill) {
      if (runStart === null) runStart = i;
    } else if (runStart !== null) {
      let dist = 0;
      let g = 0;
      for (let j = runStart; j < i; j++) {
        dist += haversine(points[j], points[j + 1]);
        const de2 = points[j + 1].ele - points[j].ele;
        if (de2 > 0) g += de2;
      }
      if (dist >= 600 && g > 0) {
        climbs.push({
          start_km: Math.round((runStart / points.length) * (distance / 1000)),
          end_km: Math.round((i / points.length) * (distance / 1000)),
          gain_m: Math.round(g),
          avg_grade_pct: round1((g / dist) * 100),
        });
      }
      runStart = null;
    }
  }

  const first = points[0]?.time ?? null;
  const last = points[points.length - 1]?.time ?? null;
  const durationSec = first !== null && last !== null && last > first ? last - first : 0;
  const distanceKm = distance / 1000;

  return {
    distance_km: round2(distanceKm),
    gain_m: Math.round(gain),
    loss_m: Math.round(loss),
    min_ele: Number.isFinite(minEle) ? Math.round(minEle) : 0,
    max_ele: Number.isFinite(maxEle) ? Math.round(maxEle) : 0,
    duration_sec: durationSec,
    avg_pace_sec: distanceKm > 0.1 && durationSec > 0 ? Math.round(durationSec / distanceKm) : 0,
    profile,
    splits,
    climbs,
    points: points.length,
  };
}

export function strategy(a: Analysis, targetSec?: number, targetPace?: number) {
  const basePace =
    targetPace && targetPace > 0
      ? targetPace
      : targetSec && targetSec > 0 && a.distance_km > 0
        ? targetSec / a.distance_km
        : a.avg_pace_sec > 0
          ? a.avg_pace_sec * 1.05
          : 420;

  const factor = (grade: number): number => {
    const g = Math.max(-25, Math.min(25, grade));
    return g >= 0 ? 1 + 0.09 * g : Math.max(0.72, 1 + 0.05 * g);
  };

  let total = 0;
  const splits = a.splits.map((s) => {
    const kmFrac = Math.min(1, s.distance_m / 1000);
    const pace = basePace * factor(s.grade_pct);
    total += pace * kmFrac;
    return {
      km: s.km,
      grade_pct: round1(s.grade_pct),
      gain_m: Math.round(s.gain_m),
      pace_sec: Math.round(pace),
      cumulative_sec: Math.round(total),
      note:
        s.grade_pct > 4
          ? "brisk hike / power hike"
          : s.grade_pct > 1.5
            ? "uphill: reduce effort and monitor heart rate"
            : s.grade_pct < -3
              ? "steep descent: stay controlled; do not sprint"
              : "steady",
    };
  });

  return {
    base_pace_sec: Math.round(basePace),
    estimated_total_sec: Math.round(total),
    splits,
    nutrition: {
      carbs_g_per_hour: 60,
      fluid_ml_per_hour: 500,
      sodium_mg_per_hour: 400,
      note: "start eating and drinking within the first 30–45 minutes; do not wait until you are thirsty",
    },
    pacing_rules: [
      "First 6 km: hold back and do not go faster than target (preserve glycogen).",
      "On climbs over 4%: power-hike; heart rate can reach Zone 4 but should not max out.",
      "On descents: use gravity, but keep your steps short and quick.",
      "Final 10 km: push only if you still have energy.",
    ],
  };
}

/** Terima [lat, lon, ele, time] dari frontend. */
export function pointsFromArray(raw: unknown): TrackPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: TrackPoint[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const lat = Number(item[0]);
    const lon = Number(item[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const ele = Number(item[2] ?? 0);
    const time = item[3] != null ? Number(item[3]) : null;
    out.push({ lat, lon, ele: Number.isFinite(ele) ? ele : 0, time });
  }
  return out;
}
