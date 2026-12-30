import { buildTrack, type TrackInput, type TrackSample } from "./recapSplits.ts";

export type Point = [number, number];
export type Sport = "run" | "bike" | "swim" | "other";
export type RecapActivity = {
  file: string;
  date: Date | null;
  calendarDate?: string | null;
  gpxStartTime?: string;
  distanceM: number | null;
  durationSec: number | null;
  gainM: number | null;
  segments: Point[][];
  track?: TrackSample[][];
  sport?: Sport;
  indoor?: boolean;
  race?: { name: string; priority: boolean };
};

function sportType(value: unknown): Sport {
  if (typeof value !== "string") return "other";
  const sport = value.toLowerCase();
  if (/run|jog/.test(sport)) return "run";
  if (/cycl|bik|ride|biking/.test(sport)) return "bike";
  if (/swim/.test(sport)) return "swim";
  return "other";
}

const rad = (v: number) => (v * Math.PI) / 180;
export function distance(a: Point, b: Point): number {
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function point(lat: unknown, lon: unknown): Point | null {
  if (typeof lat !== "number" || typeof lon !== "number" ||
    !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}

function dateValue(value: unknown): Date | null {
  if (!(value instanceof Date) && typeof value !== "string") return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

// Preserve the calendar day recorded in the source alongside the UTC instant.
export function sourceCalendarDate(value: unknown): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T|\s|$)/.exec(value.trim());
  if (!match || !Number.isFinite(new Date(value).getTime())) return null;
  const day = new Date(match[1] + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === match[1] ? match[1] : null;
}

export function activityCalendarDate(activity?: Pick<RecapActivity, "date" | "calendarDate">): string | null {
  return activity?.calendarDate ?? sourceCalendarDate(activity?.date);
}

export type GpxZone = "WIB" | "WITA" | "WIT";
const GPX_OFFSETS: Record<GpxZone, number> = { WIB: 7, WITA: 8, WIT: 9 };

export function gpxTimeInfo(raw: string, zone: GpxZone) {
  const value = raw.trim(), hours = GPX_OFFSETS[zone];
  if (!sourceCalendarDate(value)) return { date: null, calendarDate: null };
  // A timestamp without an offset is already a local wall-clock time.
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const date = dateValue(hasOffset ? value : `${value}+${String(hours).padStart(2, "0")}:00`);
  const calendarDate = date ? sourceCalendarDate(new Date(date.getTime() + hours * 3600000)) : null;
  return { date, calendarDate };
}

export function withGpxZone(activity: RecapActivity, zone: GpxZone): RecapActivity {
  return activity.gpxStartTime ? { ...activity, ...gpxTimeInfo(activity.gpxStartTime, zone) } : activity;
}

export function fitCalendarDate(start: Date | null, activity?: { timestamp?: Date; local_timestamp?: Date }): string | null {
  if (!start) return null;
  const utc = dateValue(activity?.timestamp), local = dateValue(activity?.local_timestamp);
  if (utc && local) {
    const offset = local.getTime() - utc.getTime();
    if (Math.abs(offset) <= 14 * 3600 * 1000) return sourceCalendarDate(new Date(start.getTime() + offset));
  }
  return sourceCalendarDate(start);
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function sumKnown(values: (number | null)[]): number | null {
  return values.some((v) => v !== null) ? values.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
}

export async function readRecapFile(file: File): Promise<RecapActivity> {
  if (/\.fit$/i.test(file.name)) {
    const { default: FitParser } = await import("fit-file-parser");
    const fit = await new FitParser().parseAsync(await file.arrayBuffer());
    if (!fit.sessions?.length) throw new Error("FIT file does not contain an activity session summary.");
    const segments: Point[][] = [];
    let current: Point[] = [];
    let lastTime: Date | null = null;
    for (const record of fit.records ?? []) {
      const p = point(record.position_lat, record.position_long);
      // FIT files can interleave sensor-only records between GPS samples.
      if (!p) continue;
      const time = dateValue(record.timestamp);
      const gap = lastTime && time ? (time.getTime() - lastTime.getTime()) / 1000 : 0;
      if (current.length && (distance(current[current.length - 1], p) > 200 || gap > 30 || gap < 0)) {
        if (current.length > 1) segments.push(current);
        current = [];
      }
      current.push(p);
      lastTime = time;
    }
    if (current.length > 1) segments.push(current);
    const start = dateValue(fit.sessions[0].start_time) ?? dateValue(fit.records?.find((r) => dateValue(r.timestamp))?.timestamp);
    return {
      file: file.name,
      date: start,
      calendarDate: fitCalendarDate(start, fit.activity),
      distanceM: sumKnown(fit.sessions.map((s) => numberValue(s.total_distance))),
      durationSec: sumKnown(fit.sessions.map((s) => numberValue(s.total_timer_time))),
      gainM: sumKnown(fit.sessions.map((s) => numberValue(s.total_ascent))),
      track: buildTrack([(fit.records ?? []).map(record => {
        const r = record as unknown as { distance?: number; altitude?: number; enhanced_altitude?: number; heart_rate?: number; timestamp?: Date };
        return { point: point(record.position_lat, record.position_long), metres: numberValue(r.distance),
          time: dateValue(r.timestamp)?.getTime() ?? null, elevation: r.enhanced_altitude ?? r.altitude ?? null, hr: r.heart_rate ?? null };
      })]),
      segments, sport: sportType(fit.sessions[0].sport),
      indoor: typeof fit.sessions[0].sub_sport === "string" && /treadmill|indoor|lap_swimming|stationary/i.test(fit.sessions[0].sub_sport),
    };
  }
  if (!/\.gpx$/i.test(file.name)) throw new Error("Choose a FIT or GPX file.");
  const doc = new DOMParser().parseFromString(await file.text(), "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Could not read GPX XML.");
  const groups = Array.from(doc.getElementsByTagNameNS("*", "trkseg"));
  if (!groups.length) groups.push(...Array.from(doc.getElementsByTagNameNS("*", "rte")));
  let metres = 0, gain = 0, seconds = 0, elevationPairs = 0, timedGroups = 0;
  let firstDate: Date | null = null;
  let firstCalendarDate: string | null = null;
  let firstRawTime: string | undefined;
  const trackGroups: TrackInput[][] = [];
  const segments: Point[][] = [];
  for (const group of groups) {
    let trackGroup: TrackInput[] = [];
    trackGroups.push(trackGroup);
    const nodes = Array.from(group.getElementsByTagNameNS("*", "trkpt"));
    if (!nodes.length) nodes.push(...Array.from(group.getElementsByTagNameNS("*", "rtept")));
    let pts: Point[] = [];
    let prevEle: number | null = null, start: Date | null = null, end: Date | null = null;
    let timeCount = 0;
    for (const node of nodes) {
      const lat = node.getAttribute("lat"), lon = node.getAttribute("lon");
      const p = lat !== null && lon !== null ? point(Number(lat), Number(lon)) : null;
      if (!p) {
        if (pts.length > 1) segments.push(pts);
        pts = []; prevEle = null; trackGroup = []; trackGroups.push(trackGroup); continue;
      }
      if (pts.length) metres += distance(pts[pts.length - 1], p);
      pts.push(p);
      const eleText = node.getElementsByTagNameNS("*", "ele")[0]?.textContent;
      const ele = eleText?.trim() ? Number(eleText) : NaN;
      if (Number.isFinite(ele) && prevEle !== null) {
        gain += Math.max(0, ele - prevEle);
        elevationPairs++;
      }
      prevEle = Number.isFinite(ele) ? ele : null;
      const rawTime = node.getElementsByTagNameNS("*", "time")[0]?.textContent?.trim();
      const time = rawTime ? gpxTimeInfo(rawTime, "WIB").date : null;
      const hrText = node.getElementsByTagNameNS("*", "hr")[0]?.textContent;
      trackGroup.push({ point: p, time: time?.getTime() ?? null, elevation: Number.isFinite(ele) ? ele : null,
        hr: hrText?.trim() ? Number(hrText) : null });
      if (time) {
        start ??= time; end = time;
        if (!firstDate) {
          firstDate = time; firstRawTime = rawTime ?? undefined;
          firstCalendarDate = rawTime ? gpxTimeInfo(rawTime, "WIB").calendarDate : null;
        }
        timeCount++;
      }
    }
    if (start && end && end >= start && timeCount >= 2) {
      seconds += (end.getTime() - start.getTime()) / 1000;
      timedGroups++;
    }
    if (pts.length > 1) segments.push(pts);
  }
  if (!segments.length) throw new Error("GPX file must contain at least two GPS points.");
  return {
    file: file.name, date: firstDate, calendarDate: firstCalendarDate, gpxStartTime: firstRawTime, distanceM: metres,
    durationSec: timedGroups === groups.length ? seconds : null,
    gainM: elevationPairs ? gain : null, segments, track: buildTrack(trackGroups),
    sport: sportType(doc.getElementsByTagNameNS("*", "type")[0]?.textContent),
  };
}

export type RecapTotals = { count: number; distanceM: number | null; durationSec: number | null; gainM: number | null };
export function totals(activities: RecapActivity[]): RecapTotals {
  return {
    count: activities.length,
    distanceM: sumKnown(activities.map((a) => a.distanceM)),
    durationSec: sumKnown(activities.map((a) => a.durationSec)),
    gainM: sumKnown(activities.map((a) => a.gainM)),
  };
}

export type RouteShape = Point[][];

function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points;
  const keep = new Set([0, points.length - 1]);
  const pending: [number, number][] = [[0, points.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop()!;
    const [ax, ay] = points[start], [bx, by] = points[end];
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    let furthest = -1, max = tolerance * tolerance;
    for (let i = start + 1; i < end; i++) {
      const [x, y] = points[i];
      const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
      const d = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
      if (d > max) { max = d; furthest = i; }
    }
    if (furthest !== -1) {
      keep.add(furthest); pending.push([start, furthest], [furthest, end]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

export function centerRoute(segments: Point[][], index: number): RouteShape {
  const all = segments.flat();
  if (all.length < 2) return [];
  const latitude = all.reduce((s, p) => s + p[0], 0) / all.length;
  const scale = Math.cos(rad(latitude));
  const projected = segments.map((s) => s.map(([lat, lon]): Point => [lon * scale, -lat]));
  const flat = projected.flat();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of flat) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  let radius = 0;
  for (const [x, y] of flat) radius = Math.max(radius, Math.hypot(x - cx, y - cy));
  if (!radius) return [];
  const angle = index * Math.PI * (3 - Math.sqrt(5));
  const c = Math.cos(angle), s = Math.sin(angle);
  return projected.map((segment) => {
    const result: Point[] = [];
    for (const [x, y] of segment) {
      const dx = (x - cx) / radius, dy = (y - cy) / radius;
      result.push([dx * c - dy * s, dx * s + dy * c]);
    }
    return simplify(result, 0.0015);
  }).filter((s) => s.length > 1);
}
