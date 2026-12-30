import type { RecapDesign, RecapScene } from "./recapCanvas.ts";
import { DEFAULT_PALETTE, activityDurationRange, animationScale, rgba } from "./recapFlight.ts";
import { activityCalendarDate } from "./recap.ts";
import { averagePace } from "./recapPace.ts";

type V = [number, number, number];
type P = [number, number];
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V, b: V): V => add(a, b, -1);
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => mul(a, 1 / (Math.hypot(...a) || 1));
const up: V = [0, 1, 0];

// Highlight the longest recorded route and up to three marked races.
export function routeFlightHighlights(scene: RecapScene): number[] {
  const gps = scene.routeIndices;
  if (!gps.length) return [];
  const measured = gps.filter(i => scene.activities[i].distanceM !== null);
  const longest = measured.reduce<number | null>((best, i) =>
    best === null || scene.activities[i].distanceM! > scene.activities[best].distanceM! ? i : best, null);
  const races = gps.filter(i => !!scene.activities[i].race && i !== longest)
    .sort((a, b) => Number(!!scene.activities[b].race?.priority) - Number(!!scene.activities[a].race?.priority) || a - b);
  return [...(longest === null ? [] : [longest]), ...races].slice(0, 4).sort((a, b) => a - b);
}

export function routeFlightTimeline(scene: RecapScene, requested?: number) {
  const highlights = routeFlightHighlights(scene);
  const range = activityDurationRange(scene.activities.length, highlights.length * 2.2);
  const duration = Math.max(range.min, Math.min(range.max, Math.round(requested ?? range.auto)));
  const scale = animationScale(duration);
  const flight = duration - 7 * scale, hold = 2.2 * scale, travel = flight - hold * highlights.length;
  const stops = highlights.map((index, rank) => ({
    index, start: travel * (index + 1) / (scene.activities.length + 2) + rank * hold, hold,
  }));
  return { duration, flight, travel, stops, scale, pulse: flight + 5.1 * scale };
}

export function routeFlightPhases(time: number, line: ReturnType<typeof routeFlightTimeline>) {
  const tailTime = Math.max(0, (time - line.flight) / line.scale);
  const pulsePhase = clamp((tailTime - 4.35) / 1.5);
  const spin = .32 * (tailTime - .45 * (1 - Math.exp(-tailTime / .45)));
  return { gather: ease(tailTime / 1.8), assemble: ease(tailTime / 3.8),
    pulse: Math.sin(Math.PI * pulsePhase) ** 2, spin };
}

export function routeFlightState(scene: RecapScene, time: number, requested?: number) {
  const line = routeFlightTimeline(scene, requested);
  let paused = 0;
  for (const stop of line.stops) {
    if (time < stop.start) break;
    if (time < stop.start + stop.hold)
      return { position: stop.index, highlight: stop.index, holdProgress: clamp((time - stop.start) / stop.hold) };
    paused += stop.hold;
  }
  const travelTime = Math.max(0, Math.min(line.travel, time - paused));
  return { position: -1 + (scene.activities.length + 2) * travelTime / line.travel, highlight: null, holdProgress: 0 };
}

function center(z: number): V {
  const bend = ease(z / 90);
  return [bend * 2.5 * Math.sin(z / 23), bend * 1.1 * Math.sin(z / 19 + .8), z];
}
function project(point: V, camera: V, right: V, vertical: V, forward: V): P | null {
  const d = sub(point, camera), depth = dot(d, forward);
  if (depth < .8) return null;
  return [540 + 780 * dot(d, right) / depth, 745 - 780 * dot(d, vertical) / depth];
}
// Split at GPS segment boundaries and interpolate the tip by distance along the route.
export function routeFlightTrace(segments: RecapScene["routes"][number], progress: number): P[][] {
  const total = segments.reduce((sum, segment) => sum + segment.length, 0);
  let left = total * clamp(progress);
  const result: P[][] = [];
  for (const segment of segments) {
    if (left <= 0 || segment.points.length < 2) break;
    const points: P[] = [segment.points[0]];
    for (let i = 1; i < segment.points.length; i++) {
      const length = segment.lengths[i] - segment.lengths[i - 1];
      if (left < length && length > 0) {
        const a = segment.points[i - 1], b = segment.points[i], f = left / length;
        points.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        left = 0; break;
      }
      points.push(segment.points[i]); left -= length;
    }
    if (points.length > 1) result.push(points);
  }
  return result;
}

function drawLines(ctx: CanvasRenderingContext2D, lines: (P | null)[][]) {
  ctx.beginPath();
  for (const line of lines) {
    let pen = false;
    for (const p of line) {
      if (!p || !Number.isFinite(p[0] + p[1])) { pen = false; continue; }
      if (pen) ctx.lineTo(...p); else { ctx.moveTo(...p); pen = true; }
    }
  }
  ctx.stroke();
}
function label(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, max = 950) {
  ctx.font = "700 " + size + 'px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = color; ctx.fillText(s, x, y, max);
}
function clock(seconds: number | null) {
  if (seconds === null) return "N/A";
  const t = Math.round(seconds);
  return Math.floor(t / 3600) + "h " + Math.floor(t / 60) % 60 + "m " + t % 60 + "s";
}
function dayLabel(day: string | null) {
  return day ? new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Date N/A";
}


type GlobePoint = [number, number, number, number, number];
type GlobeRoute = { latitudeCos: number; longitude: number; segments: GlobePoint[][] };
const globeRoutes = new WeakMap<RecapScene, GlobeRoute[]>();

function routeGlobeGeometry(scene: RecapScene): GlobeRoute[] {
  const cached = globeRoutes.get(scene);
  if (cached) return cached;
  const budget = Math.max(24, Math.min(240, Math.floor(36000 / Math.max(1, scene.routeIndices.length))));
  const routes = scene.routeIndices.map(index => {
    const lat = Math.asin(1 - 2 * (index + .5) / Math.max(1, scene.activities.length));
    const lon = index * Math.PI * (3 - Math.sqrt(5));
    const route = scene.routes[index];
    const total = route.reduce((sum, segment) => sum + segment.points.length, 0);
    const stride = Math.max(1, Math.ceil(total / budget));
    const segments = route.map(segment => {
      const points = segment.points;
      const sampled: GlobePoint[] = [];
      const point = ([px, py]: P): GlobePoint => {
        const u = (px - 540) / 390, v = (745 - py) / 390;
        const la = lat + v * .25, lo = lon + u * .25;
        return [540 + u * 260 + Math.sin(index * 2.4) * 50,
          745 - v * 260 + Math.cos(index * 2.4) * 50,
          Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
      };
      for (let j = 0; j < points.length; j += stride) sampled.push(point(points[j]));
      if (points.length > 1 && (points.length - 1) % stride !== 0) sampled.push(point(points[points.length - 1]));
      return sampled;
    }).filter(segment => segment.length > 1);
    return { latitudeCos: Math.cos(lat), longitude: lon, segments };
  });
  globeRoutes.set(scene, routes);
  return routes;
}

export function drawRouteFlight(ctx: CanvasRenderingContext2D, scene: RecapScene, design: RecapDesign, time: number) {
  const palette = design.palette ?? DEFAULT_PALETTE, line = routeFlightTimeline(scene, design.durationSeconds);
  const state = routeFlightState(scene, Math.min(time, line.flight), design.durationSeconds);
  const n = scene.activities.length, gap = Math.max(9, Math.min(16, 16 * Math.sqrt(12 / Math.max(1, n))));
  const z = (state.position + 1) * gap - 5;
  const camera = add(center(z), up, .8), forward = unit(sub(center(z + 12), camera));
  const right = unit(cross(up, forward)), vertical = unit(cross(forward, right));
  const { gather, assemble, pulse, spin } = routeFlightPhases(time, line);
  const progress = scene.activities.map((_, i) => {
    if (time >= line.flight) return 1;
    if (state.highlight === i) return .55 + .45 * ease(state.holdProgress / .65);
    return clamp(state.position - i + 1) * (line.stops.some(stop => stop.index === i) && state.position < i ? .55 : 1);
  });
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  // Draw distant planes first. Each GPS segment starts a separate stroke.
  if (gather < 1) {
    ctx.save(); ctx.globalAlpha = 1 - gather;
    ctx.beginPath(); ctx.rect(0, 340, 1080, 760); ctx.clip();
    const high = new Set(routeFlightHighlights(scene));
    for (let i = n - 1; i >= 0; i--) {
      const depth = (i + 1) * gap - z;
      if (depth < -5 || depth > 210) continue;
      const near = ease((depth - 1.5) / 3);
      if (near <= 0) continue;
      const segments = scene.routes[i];
      if (!segments?.length) continue;
      const hero = high.has(i), scale = hero ? 3.25 : 2.1;
      const origin = center((i + 1) * gap);
      const tilt = hero ? .18 : [0, 1.12, .52, -.28][i % 4];
      const turn = hero ? 0 : Math.sin(i * 2.4) * .42;
      const xAxis: V = [Math.cos(turn), 0, Math.sin(turn)];
      const yAxis: V = [-Math.sin(turn) * Math.sin(tilt), Math.cos(tilt), Math.cos(turn) * Math.sin(tilt)];
      const reveal = progress[i];
      ctx.strokeStyle = rgba(palette.run, Math.max(.08, .78 * (1 - depth / 230)));
      ctx.lineWidth = Math.max(1.4, Math.min(5, 26 / Math.max(5, depth))) + (state.highlight === i ? 2 : 0);
      ctx.shadowColor = palette.run; ctx.shadowBlur = state.highlight === i ? 18 : 0;
      const mapLine = (points: P[]) => points.map(([px, py]) => {
        const u = (px - 540) / 390, v = (745 - py) / 390;
        return project(add(add(origin, xAxis, u * scale), yAxis, v * scale), camera, right, vertical, forward);
      });
      const focus = state.highlight !== null && state.highlight !== i ? .3 : 1;
      ctx.strokeStyle = rgba(palette.other, .22 * near * focus * Math.max(.2, 1 - depth / 230));
      drawLines(ctx, segments.map(s => mapLine(s.points)));
      if (reveal > 0) {
        ctx.strokeStyle = rgba(palette.run, Math.max(.08, .9 * (1 - depth / 230)) * focus * near);
        const traced = routeFlightTrace(segments, reveal).map(mapLine);
        drawLines(ctx, traced);
        if (reveal < 1 && traced.length) {
          const last = traced[traced.length - 1], tip = last[last.length - 1];
          if (tip) {
            ctx.fillStyle = palette.paper; ctx.beginPath(); ctx.arc(tip[0], tip[1], 6, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }
  // With one GPS route, keep the completed shape visible as the camera passes it.
  const single = scene.routeIndices.length === 1;
  if (single && gather < 1) {
    const index = scene.routeIndices[0], linger = ease((state.position - index - .35) / .95);
    if (linger > 0) {
      ctx.save(); ctx.globalAlpha = linger * (1 - gather);
      ctx.strokeStyle = palette.run; ctx.lineWidth = 4;
      drawLines(ctx, scene.routes[index].map(s => s.points.map(([x, y]): P =>
        [540 + (x - 540) / 390 * 310, 745 + (y - 745) / 390 * 310])));
      ctx.restore();
    }
  }
  // Routes gather into a rotating sphere. The first part spreads from a flat disk.
  if (gather > 0) {
    ctx.save(); ctx.globalAlpha = gather;
    if (!single) {
      ctx.strokeStyle = rgba(palette.other, .16); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(540, 745, 345, 0, Math.PI * 2); ctx.stroke();
    }
    const sinSpin = Math.sin(spin), cosSpin = Math.cos(spin);
    for (const route of routeGlobeGeometry(scene)) {
      const front = route.latitudeCos * Math.cos(route.longitude + spin);
      const visibility = ease((front + .2) / .4);
      ctx.strokeStyle = rgba(palette.run, single ? .9 : .13 + .35 * visibility + pulse * .4);
      ctx.lineWidth = single ? 4 + pulse * 2 : 1.5 + pulse * 2;
      ctx.beginPath();
      for (const segment of route.segments) {
        for (let j = 0; j < segment.length; j++) {
          const [fx, fy, x, y, z] = segment[j];
          const gx = single ? 540 + (fx - 540) * 310 / 260 : 540 + 345 * (x * cosSpin + z * sinSpin);
          const gy = single ? 745 + (fy - 745) * 310 / 260 : 745 - 345 * y;
          const px = fx + (gx - fx) * assemble, py = fy + (gy - fy) * assemble;
          if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  const day = activityCalendarDate(scene.activities[Math.min(n - 1, Math.max(0, Math.floor(state.position)))]);
  label(ctx, design.name || "Running Lab", design.profile ? 170 : 64, 120, 38, palette.other, 520);
  if (design.profile) {
    const size = Math.min(design.profile.naturalWidth, design.profile.naturalHeight);
    ctx.save(); ctx.beginPath(); ctx.arc(108, 112, 44, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(design.profile, (design.profile.naturalWidth - size) / 2, (design.profile.naturalHeight - size) / 2, size, size, 64, 68, 88, 88); ctx.restore();
  }
  if (design.kind !== "share") label(ctx, design.label, 760, 120, 24, palette.other, 250);
  label(ctx, design.kind === "share" ? design.shareTitle || "ACTIVITY SHARE" : "Year In Sport " + design.year, 64, 245, 38, palette.run, 660);
  label(ctx, dayLabel(day), 760, 245, 24, palette.other, 260);
  if (design.kind !== "share" && /^[0-9]{4}$/.test(design.year)) {
    const start = Date.UTC(Number(design.year), 0, 1);
    const next = Date.UTC(Number(design.year) + 1, 0, 1);
    const mondayOffset = (new Date(start).getUTCDay() + 6) % 7;
    const weeks = Math.ceil(((next - start) / 86400000 + mondayOffset) / 7);
    const active = new Set<number>();
    scene.activities.forEach((a, i) => {
      const date = activityCalendarDate(a);
      if (!date || progress[i] <= 0) return;
      const ms = Date.parse(date + "T00:00:00Z");
      if (ms >= start && ms < next) active.add(Math.floor(((ms - start) / 86400000 + mondayOffset) / 7));
    });
    const step = 952 / weeks;
    for (let i = 0; i < weeks; i++) {
      ctx.fillStyle = active.has(i) ? palette.run : rgba(palette.other, .16);
      ctx.fillRect(64 + i * step, 310, Math.max(2, step - 5), 14);
    }
  }
  if (state.highlight !== null && time < line.flight) {
    const a = scene.activities[state.highlight];
    label(ctx, a.race?.name || "Longest activity", 64, 1120, 42, palette.other, 950);
    label(ctx, dayLabel(activityCalendarDate(a)) + "  ·  " + (a.distanceM === null ? "N/A" : (a.distanceM / 1000).toFixed(2) + " km"), 64, 1170, 25, palette.other);
  }
  let distance = 0, seconds = 0, gain = 0, count = 0;
  scene.activities.forEach((a, i) => {
    const p = progress[i]; distance += (a.distanceM ?? 0) * p; seconds += (a.durationSec ?? 0) * p;
    gain += (a.gainM ?? 0) * p; count += p;
  });
  label(ctx, "TOTAL DISTANCE", 64, 1275, 25, palette.run);
  label(ctx, scene.activities.some(a => a.distanceM !== null) ? (distance / 1000).toLocaleString("id-ID", { maximumFractionDigits: 2 }) + " km" : "N/A", 60, 1415, 105, palette.other);
  if (design.kind !== "share") {
  const pace = averagePace(scene.activities, progress);
  const values = [["DURATION", scene.activities.some(a => a.durationSec !== null) ? clock(seconds) : "N/A"],
    ["ELEVATION", scene.activities.some(a => a.gainM !== null) ? Math.round(gain) + " m" : "N/A"],
    [pace.partial ? "AVG PACE*" : "AVG PACE", pace.value]];
  values.forEach(([title, value], i) => {
    const x = 64 + i * 340;
    label(ctx, title, x, 1490, 21, palette.other, 300);
    label(ctx, value, x, 1540, 29, palette.other, 300);
  });
  label(ctx, Math.floor(count + .00001) + " activities", 64, 1610, 25, palette.other);
  label(ctx, design.footer, 64, 1700, 30, palette.run);
  }
  ctx.restore();
  return progress[0] ?? 0;
}
