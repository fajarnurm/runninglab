import { distance, type Point, type RecapActivity } from "./recap.ts";

export type TrackInput = {
  point?: Point | null;
  metres?: number | null;
  time?: number | null;
  elevation?: number | null;
  hr?: number | null;
};
export type TrackSample = { m: number; t: number; elevation: number | null; hr: number | null };
export type Split = { km: number; metres: number; seconds: number; complete: boolean; elevation: number | null; hr: number | null };

const finite = (n: unknown): number | null => typeof n === "number" && Number.isFinite(n) ? n : null;

// Preserve recording gaps. Never interpolate time or distance across a gap.
export function buildTrack(groups: TrackInput[][]): TrackSample[][] {
  const result: TrackSample[][] = [];
  let metres = 0;
  for (const group of groups) {
    let previous: TrackInput | null = null;
    let segment: TrackSample[] = [];
    const flush = () => { if (segment.length > 1) result.push(segment); segment = []; };
    for (const item of group) {
      const t = finite(item.time);
      const a = finite(previous?.metres), b = finite(item.metres);
      const delta = !previous ? null : a !== null && b !== null ? b - a :
        previous.point && item.point ? distance(previous.point, item.point) : null;
      const validDelta = delta !== null && delta >= 0 && delta <= 2000;
      if (validDelta) metres += delta;
      const previousTime = finite(previous?.time);
      if (t === null || previousTime === null || t <= previousTime || t - previousTime > 30000 || !validDelta) flush();
      if (t !== null) {
        const hr = finite(item.hr);
        segment.push({ m: metres, t, elevation: finite(item.elevation), hr: hr !== null && hr > 0 ? hr : null });
      }
      previous = item;
    }
    flush();
  }
  return result;
}

export function kilometreSplits(track: TrackSample[][]): Split[] {
  const buckets = new Map<number, { m: number; sec: number; elev: number; elevM: number; hrSum: number; hrSec: number }>();
  for (const segment of track) for (let i = 1; i < segment.length; i++) {
    const a = segment[i - 1], b = segment[i], dm = b.m - a.m, dt = (b.t - a.t) / 1000;
    if (dm <= 0 || dt <= 0) continue;
    let start = a.m;
    while (start < b.m - 1e-8) {
      const km = Math.floor((start + 1e-8) / 1000);
      const end = Math.min(b.m, (km + 1) * 1000);
      const fraction = (end - start) / dm;
      const bucket = buckets.get(km) ?? { m: 0, sec: 0, elev: 0, elevM: 0, hrSum: 0, hrSec: 0 };
      bucket.m += end - start; bucket.sec += dt * fraction;
      if (a.elevation !== null && b.elevation !== null) {
        bucket.elev += (b.elevation - a.elevation) * fraction; bucket.elevM += end - start;
      }
      if (a.hr !== null && b.hr !== null) {
        const first = (start - a.m) / dm, last = (end - a.m) / dm;
        const hrStart = a.hr + (b.hr - a.hr) * first, hrEnd = a.hr + (b.hr - a.hr) * last;
        bucket.hrSum += (hrStart + hrEnd) / 2 * dt * fraction; bucket.hrSec += dt * fraction;
      }
      buckets.set(km, bucket); start = end;
    }
  }
  const total = Math.max(0, ...track.map(segment => segment.at(-1)?.m ?? 0));
  return [...buckets].filter(([, bucket]) => bucket.m >= 100 - .01).sort((a, b) => a[0] - b[0]).map(([km, b]) => ({
    km: km + 1, metres: b.m, seconds: b.sec, complete: b.m >= Math.min(1000, total - km * 1000) - .01,
    elevation: b.elevM >= b.m - .01 ? b.elev : null,
    hr: b.hrSec >= b.sec - .01 ? b.hrSum / b.hrSec : null,
  }));
}

export function paceText(seconds: number, metres: number): string {
  if (!Number.isFinite(seconds + metres) || seconds <= 0 || metres <= 0) return "N/A";
  const s = Math.round(seconds * 1000 / metres);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + " /km";
}

// A trailing time window ending at the animated distance.
function lowerBound(segment: TrackSample[], value: number, key: "m" | "t") {
  let lo = 1, hi = segment.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (segment[mid][key] < value) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export function currentPace(activity: RecapActivity, progress: number): string {
  const track = activity.track;
  if (!track?.length) return "N/A";
  const last = track[track.length - 1].at(-1);
  if (!last || last.m <= 0) return "N/A";
  const target = last.m * Math.max(0, Math.min(1, progress));
  for (const segment of track) {
    if (target < segment[0].m || target > segment[segment.length - 1].m) continue;
    let i = lowerBound(segment, target, "m");
    while (i < segment.length - 1 && segment[i].m <= segment[i - 1].m) i++;
    const a = segment[i - 1], b = segment[i];
    if (b.m <= a.m) return "N/A";
    const t = a.t + (b.t - a.t) * (target - a.m) / (b.m - a.m);
    const from = Math.max(segment[0].t, t - 30000);
    if (t - from < 3000) return "N/A";
    const j = lowerBound(segment, from, "t");
    const x = segment[j - 1], y = segment[j];
    const m = x.m + (y.m - x.m) * (from - x.t) / (y.t - x.t);
    return paceText((t - from) / 1000, target - m);
  }
  return "N/A";
}
