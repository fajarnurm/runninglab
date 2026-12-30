import { shareInfo } from "./recapShare.ts";
import { activityCalendarDate, type RecapActivity } from "./recap.ts";
import { averagePace } from "./recapPace.ts";
import type { RecapDesign, RecapScene } from "./recapCanvas.ts";
import type { Sport } from "./recap.ts";

export type RecapPalette = Record<Sport | "paper" | "apricot", string>;
export const DEFAULT_PALETTE: RecapPalette = {
  run: "#fc6412", bike: "#14a85c", swim: "#1880f0", other: "#211b17",
  paper: "#fffaf1", apricot: "#ffcf9e",
};
export const PALETTE_PRESETS: Record<string, RecapPalette> = {
  "Sport klasik": DEFAULT_PALETTE,
  "Senja": { run: "#df482f", bike: "#95702f", swim: "#585fbb", other: "#312126", paper: "#fff5e8", apricot: "#f6b69a" },
  "Pesisir": { run: "#e45b34", bike: "#008c78", swim: "#246bc8", other: "#182b36", paper: "#f4fbf7", apricot: "#bce5df" },
  "Lavender": { run: "#d64b76", bike: "#49846d", swim: "#6558cb", other: "#292039", paper: "#fbf7ff", apricot: "#ddd0f5" },
};
export function rgba(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${alpha})`;
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const p = clamp(x); return p * p * (3 - 2 * p); };

export type DurationRange = { min: number; auto: number; max: number };
// Scale every phase of the animation with the chosen video duration.
export const animationScale = (duration: number) => duration / 30;
// Both templates share the same export limits. More activities and race holds use more time.
export function activityDurationRange(count: number, holds = 0): DurationRange {
  const auto = Math.min(60, Math.max(25, Math.ceil(25 + Math.max(0, count - 1) * .12 + holds)));
  return { min: 25, auto, max: 60 };
}

export function flightDurationRange(scene: RecapScene): DurationRange {
  const holds = scene.activities.reduce((sum, a) => sum + (a.race ? a.race.priority ? 2.8 : 2.2 : 0), 0);
  return activityDurationRange(scene.activities.length, holds);
}

export function flightTimeline(scene: RecapScene, requestedDuration?: number) {
  const races = scene.activities.flatMap((a, index) =>
    a.race ? [{ index, hold: a.race.priority ? 2.8 : 2.2 }] : []);
  const requestedHolds = races.reduce((sum, r) => sum + r.hold, 0);
  const range = flightDurationRange(scene);
  const duration = Math.max(range.min, Math.min(range.max, Math.round(requestedDuration ?? range.auto)));
  const scale = animationScale(duration);
  const flight = duration - 7 * scale;
  for (const race of races) race.hold *= scale;
  // Keep time for travel even when the number of races exceeds the available duration.
  const scaledHolds = requestedHolds * scale;
  const holdScale = scaledHolds ? Math.min(1, flight * .55 / scaledHolds) : 1;
  for (const race of races) race.hold *= holdScale;
  const holds = scaledHolds * holdScale;
  const travel = flight - holds;
  let preceding = 0;
  const stops = races.map((race) => {
    const start = travel * (race.index + 1) / (scene.activities.length + 3.7) + preceding;
    preceding += race.hold;
    return { ...race, start };
  });
  return { flight, travel, duration, stops, scale };
}

export function flightPosition(scene: RecapScene, time: number, duration?: number) {
  const timeline = flightTimeline(scene, duration);
  let previousEnd = 0, previousPosition = -1;
  for (const stop of timeline.stops) {
    if (time < stop.start) {
      const p = smooth((time - previousEnd) / Math.max(.001, stop.start - previousEnd));
      return { position: previousPosition + (stop.index - previousPosition) * p, race: null, raceProgress: 0 };
    }
    if (time >= stop.start && time < stop.start + stop.hold)
      return { position: stop.index, race: stop.index, raceProgress: (time - stop.start) / stop.hold };
    previousEnd = stop.start + stop.hold; previousPosition = stop.index;
  }
  const p = smooth((time - previousEnd) / Math.max(.001, timeline.flight - previousEnd));
  const position = previousPosition + (scene.activities.length + 2.7 - previousPosition) * p;
  return { position, race: null, raceProgress: 0 };
}

type XY = [number, number];
type XYZ = [number, number, number];
const CX = 540, CY = 745, R = 350;

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number,
  color: string, weight = 700, maxWidth?: number) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = color;
  if (maxWidth) ctx.fillText(value, x, y, maxWidth);
  else ctx.fillText(value, x, y);
}

function routeSegments(scene: RecapScene, index: number): XY[][] {
  const route = scene.routes[index];
  if (route?.length) return route.map((segment) => segment.points.map(([x, y]) => [(x - 540) / 390, (y - 745) / 390]));
  if (!scene.activities[index].indoor) return [];
  const sport = scene.activities[index].sport;
  if (sport !== "run" && sport !== "bike" && sport !== "swim") return [];
  // Indoor activity shapes are illustrative and are kept small in the flight.
  if (sport === "swim") return [Array.from({ length: 7 }, (_, i): XY => [i % 2 ? .28 : -.28, (i - 3) * .055])];
  return [Array.from({ length: 49 }, (_, i): XY => [.33 * Math.cos(i * Math.PI / 24), .14 * Math.sin(i * Math.PI / 24)])];
}

function path(ctx: CanvasRenderingContext2D, segments: XY[][], progress = 1) {
  if (progress >= 1) {
    ctx.beginPath();
    for (const segment of segments) {
      if (!segment.length) continue;
      ctx.moveTo(...segment[0]);
      for (let i = 1; i < segment.length; i++) ctx.lineTo(...segment[i]);
    }
    ctx.stroke();
    return;
  }
  const lengths = segments.map((s) => s.slice(1).map((p, i) => Math.hypot(p[0] - s[i][0], p[1] - s[i][1])));
  let remaining = lengths.flat().reduce((a, b) => a + b, 0) * clamp(progress);
  ctx.beginPath();
  for (let j = 0; j < segments.length && remaining > 0; j++) {
    const segment = segments[j];
    if (!segment.length) continue;
    ctx.moveTo(...segment[0]);
    for (let i = 1; i < segment.length; i++) {
      const length = lengths[j][i - 1];
      if (remaining < length && length > 0) {
        const a = segment[i - 1], b = segment[i], f = remaining / length;
        ctx.lineTo(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
        remaining = 0; break;
      }
      ctx.lineTo(...segment[i]); remaining -= length;
    }
  }
  ctx.stroke();
}

// Return only the end of the revealed path, keeping GPS segments separate.
export function routeTrail(segments: XY[][], progress: number, maxLength = 65): { segments: XY[][]; tip: XY } | null {
  const lengths = segments.map((segment) => segment.slice(1).map((point, i) =>
    Math.hypot(point[0] - segment[i][0], point[1] - segment[i][1])));
  const total = lengths.flat().reduce((sum, length) => sum + length, 0);
  if (total <= 0 || progress <= 0 || maxLength <= 0) return null;
  const end = total * clamp(progress), start = Math.max(0, end - maxLength);
  const trail: XY[][] = [];
  let offset = 0;
  for (let s = 0; s < segments.length; s++) {
    let part: XY[] | null = null;
    for (let j = 0; j < lengths[s].length; j++) {
      const length = lengths[s][j], next = offset + length;
      if (length > 0 && next > start && offset < end) {
        const a = segments[s][j], b = segments[s][j + 1];
        const at = (distance: number): XY => {
          const f = clamp((distance - offset) / length);
          return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        };
        if (!part) { part = [at(Math.max(start, offset))]; trail.push(part); }
        part.push(at(Math.min(end, next)));
      }
      offset = next;
    }
  }
  const last = trail.at(-1);
  return last?.length ? { segments: trail, tip: last[last.length - 1] } : null;
}

function colorFor(scene: RecapScene, i: number, palette: RecapPalette) {
  return palette[scene.activities[i].sport ?? "other"];
}

function rotate([x, y, z]: XYZ, cos: number, sin: number): XYZ {
  const a = x * cos + z * sin;
  const b = -x * sin + z * cos;
  return [a, y * PITCH_COS - b * PITCH_SIN, y * PITCH_SIN + b * PITCH_COS];
}
const PITCH_COS = Math.cos(-.12), PITCH_SIN = Math.sin(-.12);

type GlobeItem = { i: number; plane: XY[][]; lines: XYZ[][]; depth: number };
const globeCache = new WeakMap<RecapScene, GlobeItem[]>();
function globeGeometry(scene: RecapScene): GlobeItem[] {
  const cached = globeCache.get(scene);
  if (cached) return cached;
  const raceIndices = scene.activities.flatMap((a, i) => a.race ? [i] : []);
  const items: GlobeItem[] = [];
  for (let i = 0; i < scene.activities.length; i++) {
    const rank = raceIndices.indexOf(i);
    const lat = rank >= 0 ? (rank / Math.max(1, raceIndices.length - 1) - .5) * .95
      : Math.asin(1 - 2 * (i + .5) / Math.max(1, scene.activities.length)) * .87;
    const lon = rank >= 0 ? (rank / Math.max(1, raceIndices.length - 1) - .5) * 1.1
      : i * Math.PI * (3 - Math.sqrt(5));
    const plane = routeSegments(scene, i);
    const lines = plane.map((s) => s.map(([u, v]): XYZ => {
      const la = lat - v * .24, lo = lon + u * .24;
      return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
    }));
    if (lines.length) items.push({ i, plane, lines, depth: lines[0][0][2] });
  }
  globeCache.set(scene, items);
  return items;
}

// Each route keeps its identity while moving from the flight plane to its globe position.
export function routeMotion(position: number, index: number) {
  const age = position - index;
  return {
    reveal: smooth(age + 1),
    assembly: smooth((age - .08) / 2.6),
  };
}

export function flightReveal(position: number, index: number, race: boolean, raceIndex: number | null, raceProgress: number) {
  const reveal = routeMotion(position, index).reveal;
  if (raceIndex === index) return .65 + .35 * smooth(raceProgress / .22);
  return race && position < index ? reveal * .65 : reveal;
}

function journey(ctx: CanvasRenderingContext2D, scene: RecapScene, palette: RecapPalette,
  time: number, requestedDuration?: number) {
  const timeline = flightTimeline(scene, requestedDuration);
  const state = flightPosition(scene, Math.min(time, timeline.flight), requestedDuration);
  const position = state.position;
  const loop = clamp((time - (timeline.flight + 5 * timeline.scale)) / (2 * timeline.scale));
  const zoom = 1 + 3.5 * smooth(loop);
  const yaw = Math.sin(time / timeline.scale * .65) * .16;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const targets = new Map(globeGeometry(scene).map((item) => [item.i, item]));
  const pulse = Math.max(0, 1 - Math.abs(time - (timeline.flight + 2.3 * timeline.scale)) / (.8 * timeline.scale));
  let focus = state.race, focusStrength = focus === null ? 0 : 1;
  if (focus === null) {
    for (const stop of timeline.stops) {
      const strength = 1 - smooth(Math.abs(position - stop.index) / .65);
      if (strength > focusStrength) { focus = stop.index; focusStrength = strength; }
    }
  }
  const assembly = smooth((position + 1) / Math.max(1, scene.activities.length + 3.7));
  ctx.strokeStyle = rgba(palette.other, .17 * assembly);
  ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(CX, CY, 355 * zoom, 0, Math.PI * 2); ctx.stroke();

  const layers = scene.activities.flatMap((_, index) => {
    const motion = routeMotion(position, index);
    const z = (index - position) * 105;
    if (z >= 1900 && motion.assembly === 0) return [];
    const target = targets.get(index);
    if (!target) return [];
    return [{ index, motion, z, target, depth: motion.assembly * (target.depth + 1) / 2 - (1 - motion.assembly) * z / 1900 }];
  }).sort((a, b) => a.depth - b.depth);

  let activeTrail: { segments: XY[][]; tip: XY; color: string; opacity: number } | null = null;
  const drawingIndex = state.race ?? Math.floor(position + 1);
  for (const { index, motion, z, target } of layers) {
    const a = motion.assembly;
    const scale = 640 / (640 + Math.max(-95, z));
    let depth = 0;
    // Plane and globe use identical point ordering, including separate GPS segments.
    const segments = target.plane.map((line, s): XY[] => line.map(([u, v], j): XY => {
        const px = CX + u * R * scale, py = CY + v * R * scale;
        if (a === 0) return [px, py];
        const [x, y, zz] = rotate(target.lines[s][j], cos, sin);
        depth += zz;
        const gx = CX + x * 355 * zoom, gy = CY - y * 355 * zoom;
        return [px + (gx - px) * a, py + (gy - py) * a];
    }));
    const points = target.lines.reduce((sum, line) => sum + line.length, 0);
    depth = points ? depth / points : 0;
    const distanceOpacity = Math.max(0, 1 - Math.max(0, z) / 1900);
    const globeOpacity = depth > 0 ? (scene.activities[index].race ? .95 : .48) : .09;
    const focusOpacity = index === focus ? 1 : 1 - .84 * focusStrength;
    const opacity = (distanceOpacity * .68 * (1 - a) + globeOpacity * a) * focusOpacity;
    const color = colorFor(scene, index, palette);
    const selected = index === focus ? focusStrength : 0;
    ctx.strokeStyle = rgba(color, Math.min(1, opacity + pulse * a * .35));
    ctx.lineWidth = (Math.max(1.2, 3.2 * scale) * (1 - a) + (scene.activities[index].race ? 4 : 1.5) * a)
      + selected * 4 + pulse * a * 2;
    ctx.shadowColor = color; ctx.shadowBlur = selected * 19 + pulse * a * 10;
    const reveal = flightReveal(position, index, !!scene.activities[index].race, state.race, state.raceProgress);
    if (reveal < 1 && a === 0) {
      ctx.strokeStyle = rgba(color, opacity * .2); path(ctx, segments);
      ctx.strokeStyle = rgba(color, opacity);
    }
    path(ctx, segments, reveal);
    if (index === drawingIndex && a === 0 && reveal > 0 && reveal < 1) {
      const trail = routeTrail(segments, reveal);
      if (trail) activeTrail = { ...trail, color, opacity: Math.min(1, reveal * 12, (1 - reveal) * 12) };
    }
    ctx.shadowBlur = 0;
  }
  if (activeTrail) {
    const { segments, tip, color, opacity } = activeTrail;
    ctx.strokeStyle = rgba(color, opacity); ctx.lineWidth = 6;
    ctx.shadowColor = color; ctx.shadowBlur = 18;
    path(ctx, segments);
    ctx.fillStyle = rgba(palette.paper, opacity);
    ctx.beginPath(); ctx.arc(tip[0], tip[1], 6, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
  }
  return state;
}

function dateLabel(activity: RecapActivity) {
  const day = activityCalendarDate(activity);
  const date = day ? new Date(day + "T00:00:00Z") : null;
  return date ? date.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Tanggal tidak tersedia";
}
function timeLabel(seconds: number | null) {
  if (seconds === null) return "Waktu N/A";
  const n = Math.round(seconds);
  return `${Math.floor(n / 3600)}h ${Math.floor(n / 60) % 60}m ${n % 60}s`;
}

export function drawFlight(ctx: CanvasRenderingContext2D, scene: RecapScene, design: RecapDesign, time: number) {
  const palette = design.palette ?? DEFAULT_PALETTE, timeline = flightTimeline(scene, design.durationSeconds);
  const t = Math.max(0, Math.min(timeline.duration, time));
  const inGlobe = t >= timeline.flight;
  const loop = clamp((t - (timeline.flight + 5 * timeline.scale)) / (2 * timeline.scale));
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.save(); ctx.globalAlpha = 1 - smooth((loop - .55) / .45);
  const state = journey(ctx, scene, palette, t, design.durationSeconds);
  ctx.restore();
  if (loop > .55) {
    ctx.save(); ctx.globalAlpha = smooth((loop - .55) / .45);
    journey(ctx, scene, palette, 0, design.durationSeconds); ctx.restore();
  }
  if (design.profile) {
    const size = Math.min(design.profile.naturalWidth, design.profile.naturalHeight);
    ctx.save(); ctx.beginPath(); ctx.arc(108, 112, 44, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(design.profile, (design.profile.naturalWidth - size) / 2, (design.profile.naturalHeight - size) / 2,
      size, size, 64, 68, 88, 88); ctx.restore();
  }
  text(ctx, design.name || "Running Lab", design.profile ? 170 : 64, 120, 38, palette.other, 700, 510);
  if (design.kind !== "share") text(ctx, design.label, 760, 120, 24, palette.other, 700, 250);
  text(ctx, design.kind === "share" ? design.shareTitle?.trim() || "ACTIVITY SHARE" : `YEAR IN SPORT ${design.year}`,
    64, 240, 43, palette.run, 680);
  const pos = state.position;
  const monthIndex = inGlobe && loop < .99 ? scene.activities.length - 1
    : Math.min(scene.activities.length - 1, Math.max(0, Math.floor(pos)));
  const day = activityCalendarDate(scene.activities[monthIndex]);
  const month = day ? new Date(day + "T00:00:00Z").toLocaleDateString("en", {
    month: "short", timeZone: "UTC",
  }).toUpperCase() : "";
  if (design.kind === "share") text(ctx, shareInfo(scene.activities[0]).date, 780, 240, 25, palette.other, 700, 240);
  else text(ctx, month, 915, 240, 27, palette.other);
  if (state.race !== null) {
    const a = scene.activities[state.race];
    text(ctx, a.race?.name || a.file, 64, 1128, 42, palette.other, 800, 940);
    text(ctx, `${dateLabel(a)}  ·  ${a.distanceM === null ? "Jarak N/A" : (a.distanceM / 1000).toFixed(2) + " km"}  ·  ${timeLabel(a.durationSec)}`,
      64, 1172, 25, palette.other, 600, 950);
  }
  const reset = 1 - smooth(loop);
  const progress = scene.activities.map((a, i) => inGlobe ? reset :
    flightReveal(pos, i, !!a.race, state.race, state.raceProgress));
  let distance = 0, seconds = 0, gain = 0, count = 0;
  const sports = { run: 0, bike: 0, swim: 0 };
  scene.activities.forEach((a, i) => {
    const p = progress[i]; count += p;
    distance += (a.distanceM ?? 0) * p; seconds += (a.durationSec ?? 0) * p; gain += (a.gainM ?? 0) * p;
    if (a.sport && a.sport !== "other") sports[a.sport] += (a.distanceM ?? 0) * p;
  });
  text(ctx, "TOTAL DISTANCE", 64, 1280, 25, palette.other);
  const known = scene.activities.some((a) => a.distanceM !== null);
  text(ctx, known ? `${(distance / 1000).toLocaleString("id-ID", { maximumFractionDigits: 2 })} km` : "N/A",
    60, 1405, 100, palette.other, 800, 950);
  const durationText = scene.activities.some((a) => a.durationSec !== null) ? timeLabel(seconds) : "Waktu N/A";
  const gainText = scene.activities.some((a) => a.gainM !== null) ? `${Math.round(gain)} m` : "Elevasi N/A";
  if (design.kind !== "share") {
    (["run", "bike", "swim"] as const).forEach((sport, i) => {
      const x = 64 + i * 340;
      ctx.fillStyle = palette[sport]; ctx.fillRect(x, 1460, 260, 7);
      text(ctx, sport.toUpperCase(), x, 1505, 24, palette.other);
      const exists = scene.activities.some((a) => a.sport === sport && a.distanceM !== null);
      text(ctx, exists ? `${(sports[sport] / 1000).toLocaleString("id-ID", { maximumFractionDigits: 2 })} km` : "N/A", x, 1550, 30, palette.other, 700, 300);
    });
    text(ctx, `${durationText}  ·  ${gainText}  ·  ${Math.floor(count + .00001)} activities`,
      64, 1620, 26, palette.other, 600, 920);
  const pace = averagePace(scene.activities, progress);
  text(ctx, `AVG PACE${pace.partial ? "*" : ""}  ·  ${pace.value}`, 64, 1660, 26, palette.other, 700, 920);
  text(ctx, design.footer, 64, 1700, 30, palette.run, 700, 900);
  }
  ctx.restore();
  return progress[0] ?? 0;
}
