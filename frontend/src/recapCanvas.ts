import { drawRouteFlight, routeFlightTimeline } from "./recapRouteFlight.ts";
import { drawShareDetails } from "./recapSplitDraw.ts";
import { averagePace } from "./recapPace.ts";
import { shareInfo } from "./recapShare.ts";
import { activityCalendarDate, centerRoute, totals, type RecapActivity, type RouteShape, type Point } from "./recap.ts";
import { DEFAULT_PALETTE, drawFlight, flightTimeline, flightDurationRange, activityDurationRange, animationScale, rgba, type DurationRange, type RecapPalette } from "./recapFlight.ts";

export const RECAP_SECONDS = 25;
export const PULSE_TIME = RECAP_SECONDS - 3.57;
const W = 1080, H = 1920, CX = 540, CY = 745, R = 390;
const ink = "#211b17";
export type RecapBackgroundMode = "light" | "dark" | "transparent" | "media" | "map";
export const DARK_BACKGROUND = { paper: "#151820", apricot: "#292332", other: "#f5eee6" };

type Stroke = { points: [number, number][]; lengths: number[]; length: number };
export type RecapScene = {
  activities: RecapActivity[];
  routes: Stroke[][];
  routeIndices: number[];
};
export type RecapDesign = {
  name: string;
  label: string;
  footer: string;
  year: string;
  background: HTMLImageElement | HTMLVideoElement | null;
  backgroundMode?: RecapBackgroundMode;
  profile: HTMLImageElement | null;
  template?: "circle" | "flight" | "routeflight";
  kind?: "recap" | "share";
  shareTitle?: string;
  palette?: RecapPalette;
  durationSeconds?: number;
  mapRoute?: RouteShape | null;
  mapGradient?: boolean;
  mapStyle?: "light" | "dark";
  backgroundZoom?: number;
  backgroundPan?: Point;
};

export function recapDurationRange(scene: RecapScene, template: RecapDesign["template"]): DurationRange {
  if (template === "routeflight") return activityDurationRange(scene.activities.length, routeFlightTimeline(scene).stops.length * 2.2);
  if (template === "flight") return flightDurationRange(scene);
  return activityDurationRange(scene.activities.length);
}
export function recapDuration(scene: RecapScene, design: RecapDesign) {
  if (design.template === "routeflight") return routeFlightTimeline(scene, design.durationSeconds).duration;
  if (design.template === "flight") return flightTimeline(scene, design.durationSeconds).duration;
  const range = recapDurationRange(scene, design.template);
  return Math.max(range.min, Math.min(range.max, Math.round(design.durationSeconds ?? range.auto)));
}
export function recapPulseTime(scene: RecapScene, design: RecapDesign) {
  if (design.template === "routeflight") {
    const line = routeFlightTimeline(scene, design.durationSeconds);
    return line.pulse;
  }
  if (design.template === "flight") {
    const line = flightTimeline(scene, design.durationSeconds);
    return line.flight + 2.3 * line.scale;
  }
  const duration = recapDuration(scene, design);
  return duration - 3.57 * animationScale(duration);
}

function strokes(shape: RouteShape, centered = true): Stroke[] {
  return shape.map((segment) => {
    const points = segment.map(([x, y]): [number, number] => centered ? [CX + x * R, CY + y * R] : [x, y]);
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    }
    return { points, lengths, length: lengths.at(-1) ?? 0 };
  });
}

const routeCache = new WeakMap<Point[][], Map<number, Stroke[]>>();
export function prepareScene(input: RecapActivity[]): RecapScene {
  const activities = [...input].sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
  const routes = activities.map((a, i) => {
    let byIndex = routeCache.get(a.segments);
    if (!byIndex) { byIndex = new Map(); routeCache.set(a.segments, byIndex); }
    let route = byIndex.get(i);
    if (!route) { route = strokes(centerRoute(a.segments, i)); byIndex.set(i, route); }
    return route;
  });
  return { activities, routes, routeIndices: routes.flatMap((r, i) => r.length ? [i] : []) };
}

function cover(ctx: CanvasRenderingContext2D, media: HTMLImageElement | HTMLVideoElement, zoom = 1, pan: Point = [0, 0]) {
  const w = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
  const h = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
  if (!w || !h) return;
  const scale = Math.max(W / w, H / h) * Math.max(.5, zoom);
  const width = w * scale, height = h * scale;
  const maxX = Math.max(0, (width - W) / 2), maxY = Math.max(0, (height - H) / 2);
  const x = Math.max(-maxX, Math.min(maxX, pan[0]));
  const y = Math.max(-maxY, Math.min(maxY, pan[1]));
  ctx.drawImage(media, (W - width) / 2 + x, (H - height) / 2 + y, width, height);
}

function paintLabel(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, weight = 600, color = ink, maxWidth?: number) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  if (maxWidth) ctx.fillText(value, x, y, maxWidth);
  else ctx.fillText(value, x, y);
}

export function drawVideoCredit(ctx: CanvasRenderingContext2D, _scene: RecapScene, design: RecapDesign) {
  const palette = design.palette ?? DEFAULT_PALETTE;
  const color = design.backgroundMode === "map" && design.mapStyle === "dark" ? "rgba(248, 245, 238, .72)" : rgba(palette.other, .68);
  ctx.save();
  ctx.textAlign = "right";
  paintLabel(ctx, "Runninglab @ 2026", 1016, 1830, 22, 500, color);
  ctx.restore();
}

function strokeRoute(ctx: CanvasRenderingContext2D, route: Stroke[], progress: number): [number, number] | null {
  const total = route.reduce((s, p) => s + p.length, 0);
  let remaining = total * Math.max(0, Math.min(1, progress));
  let tip: [number, number] | null = null;
  ctx.beginPath();
  for (const segment of route) {
    if (remaining <= 0 || segment.points.length < 2) break;
    ctx.moveTo(...segment.points[0]);
    for (let i = 1; i < segment.points.length; i++) {
      const a = segment.points[i - 1], b = segment.points[i];
      const len = segment.lengths[i] - segment.lengths[i - 1];
      if (remaining < len && len > 0) {
        const f = remaining / len;
        tip = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        ctx.lineTo(...tip);
        remaining = 0;
        break;
      }
      ctx.lineTo(...b);
      tip = b;
      remaining -= len;
    }
  }
  ctx.stroke();
  return tip;
}

function duration(seconds: number | null): string {
  if (seconds === null) return "N/A";
  const n = Math.round(seconds);
  return `${Math.floor(n / 3600)}h ${String(Math.floor(n / 60) % 60).padStart(2, "0")}m ${String(n % 60).padStart(2, "0")}s`;
}

export function circleProgress(time: number, drawEnd: number, count: number) {
  const drawTime = Math.min(drawEnd, Math.max(drawEnd * .5 / 25.5, drawEnd * 2.2 / Math.max(1, count + 1.2)));
  const step = count > 1 ? (drawEnd - drawTime) / (count - 1) : 0;
  return Array.from({ length: count }, (_, i) => Math.max(0, Math.min(1, (time - i * step) / drawTime)));
}

export function drawRecap(ctx: CanvasRenderingContext2D, scene: RecapScene, design: RecapDesign, time: number) {
  const t = Math.max(0, Math.min(recapDuration(scene, design), time));
  const mapNight = design.backgroundMode === "map" && design.mapStyle === "dark";
  const basePalette = design.palette ?? DEFAULT_PALETTE;
  const palette = mapNight ? { ...basePalette, other: "#f8f5ee" } : basePalette;
  ctx.clearRect(0, 0, W, H);
  const dark = design.backgroundMode === "dark" || design.backgroundMode === "transparent" || mapNight;
  const muted = dark ? rgba(palette.other, .76) : "#694936";
  const label = (context: CanvasRenderingContext2D, value: string, x: number, y: number, size: number,
    weight = 600, color = palette.other, maxWidth?: number) =>
    paintLabel(context, value, x, y, size, weight, color, maxWidth);
  if (design.backgroundMode !== "transparent") {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, palette.paper); bg.addColorStop(1, palette.apricot);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  }
  if (design.background && (!design.backgroundMode || design.backgroundMode === "media" || design.backgroundMode === "map")) {
    if (design.backgroundMode === "map") {
      ctx.drawImage(design.background, 0, 0, W, H);
      ctx.fillStyle = mapNight ? "rgba(10, 14, 22, .14)" : "rgba(255, 248, 237, .16)";
      ctx.fillRect(0, 0, W, H);
      const lowerWash = ctx.createLinearGradient(0, 1080, 0, H);
      lowerWash.addColorStop(0, mapNight ? "rgba(10, 14, 22, .04)" : "rgba(255, 248, 237, .04)");
      lowerWash.addColorStop(1, mapNight ? "rgba(10, 14, 22, .78)" : "rgba(255, 248, 237, .76)");
      ctx.fillStyle = lowerWash;
      ctx.fillRect(0, 1080, W, H - 1080);
      if (design.mapGradient && !mapNight) {
        const colorWash = ctx.createLinearGradient(0, 0, W, H);
        colorWash.addColorStop(0, rgba(palette.paper, .32));
        colorWash.addColorStop(1, rgba(palette.apricot, .32));
        ctx.fillStyle = colorWash;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.fillStyle = mapNight ? "rgba(14, 18, 26, .88)" : "rgba(255, 248, 237, .82)";
      ctx.fillRect(0, 188, W, 28);
      ctx.textAlign = "right";
      paintLabel(ctx, "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", 1016, 208, 14, 500, mapNight ? "#f8f5ee" : "#473b32");
      ctx.textAlign = "left";
    } else {
      cover(ctx, design.background, design.backgroundZoom, design.backgroundPan);
      ctx.fillStyle = "rgba(255, 238, 218, .68)";
      ctx.fillRect(0, 0, W, H);
    }
  }
  if (design.template === "routeflight") { const p = drawRouteFlight(ctx, scene, design, t); if (design.kind === "share") drawShareDetails(ctx, scene.activities[0], palette, p, design.footer); return; }
  if (design.template === "flight") { const p = drawFlight(ctx, scene, design, t); if (design.kind === "share") drawShareDetails(ctx, scene.activities[0], palette, p, design.footer); return; }
  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const totalTime = recapDuration(scene, design);
  const scale = animationScale(totalTime);
  const pulseU = (t - (totalTime - 3.7 * scale)) / (1.5 * scale);
  const pulse = pulseU < 0 || pulseU >= 1 ? 0 :
    pulseU < 0.1 ? Math.sin((pulseU / 0.1) * Math.PI / 2) : (1 - (pulseU - 0.1) / 0.9) ** 2;
  const drawEnd = totalTime - 4.5 * scale;
  const progress = circleProgress(t, drawEnd, scene.activities.length);
  const active: { index: number; progress: number }[] = [];
  const mapRoutes = design.backgroundMode === "map" && design.mapRoute ? strokes(design.mapRoute, false) : null;
  scene.routeIndices.forEach((index) => {
    const p = progress[index];
    if (p <= 0) return;
    if (p < 1) { active.push({ index, progress: p }); return; }
    ctx.strokeStyle = pulse > 0 ? rgba(palette.run, 0.25 + 0.7 * pulse) : rgba(palette.other, .25);
    ctx.lineWidth = 1 + pulse * 1.4;
    if (pulse > 0.05) { ctx.shadowColor = palette.run; ctx.shadowBlur = 12 * pulse; }
    strokeRoute(ctx, mapRoutes ?? scene.routes[index], 1);
    ctx.shadowBlur = 0;
  });
  for (const { index, progress } of active) {
    const fade = progress < 0.78 ? 1 : Math.max(0.2, (1 - progress) / 0.22);
    ctx.strokeStyle = rgba(palette.run, fade);
    ctx.lineWidth = 3;
    ctx.shadowColor = palette.run; ctx.shadowBlur = 16;
    const tip = strokeRoute(ctx, mapRoutes ?? scene.routes[index], progress);
    ctx.shadowBlur = 0;
    if (tip) {
      ctx.beginPath(); ctx.arc(...tip, 6, 0, Math.PI * 2); ctx.fillStyle = palette.run; ctx.fill();
      ctx.beginPath(); ctx.arc(...tip, 3.5, 0, Math.PI * 2); ctx.fillStyle = "#fffaf1"; ctx.fill();
    }
  }
  ctx.restore();

  if (design.profile) {
    ctx.save(); ctx.beginPath(); ctx.arc(108, 112, 44, 0, Math.PI * 2); ctx.clip();
    const size = Math.min(design.profile.naturalWidth, design.profile.naturalHeight);
    ctx.drawImage(design.profile, (design.profile.naturalWidth - size) / 2, (design.profile.naturalHeight - size) / 2,
      size, size, 64, 68, 88, 88);
    ctx.restore();
  }
  const left = design.profile ? 170 : 64;
  ctx.textBaseline = "alphabetic";
  label(ctx, design.name || "Running Lab", left, 119, 38, 700, palette.other, 560);
  label(ctx, "RUNNING LAB", left, 150, 20, 700, muted);
  if (design.kind !== "share" && design.label) {
    ctx.font = '700 23px "Segoe UI", system-ui, sans-serif';
    const width = Math.min(310, ctx.measureText(design.label).width + 38);
    const x = 1016 - width;
    ctx.strokeStyle = dark ? muted : "#795337"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(x, 89, width, 54, 27); ctx.stroke();
    ctx.textAlign = "center"; label(ctx, design.label, x + width / 2, 124, 23, 700, palette.other, width - 24); ctx.textAlign = "left";
  }
  ctx.strokeStyle = dark ? muted : "#bf9678"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(64, 187); ctx.lineTo(1016, 187); ctx.stroke();

  const partial = scene.activities.map((a, i) => ({
    ...a,
    distanceM: a.distanceM === null ? null : a.distanceM * progress[i],
    durationSec: a.durationSec === null ? null : a.durationSec * progress[i],
    gainM: a.gainM === null ? null : a.gainM * progress[i],
  }));
  const sum = totals(partial);
  const count = Math.min(scene.activities.length, Math.floor(progress.reduce((a, b) => a + b, 0) + 0.00001));
  if (design.kind === "share") {
    const info = shareInfo(scene.activities[0]);
    label(ctx, design.shareTitle?.trim() || "ACTIVITY SHARE", 64, 1207, 32, 700, palette.run, 650);
    const distance = sum.distanceM === null ? "N/A" : `${(sum.distanceM / 1000).toLocaleString("id-ID", { maximumFractionDigits: 2 })} km`;
    label(ctx, distance, 60, 1390, 135, 800, palette.other, 650);
    label(ctx, info.sport, 735, 1283, 36, 700, palette.other, 280);
    label(ctx, info.date, 737, 1325, 22, 700, muted, 280);
  } else {
    label(ctx, "YEAR IN SPORT", 64, 1207, 32, 700, palette.run);
    ctx.save(); ctx.translate(60, 1390); ctx.scale(1.2, 1);
    label(ctx, design.year, 0, 0, 190, 800); ctx.restore();
    label(ctx, String(count), 735, 1283, 52, 700);
    label(ctx, "ACTIVITIES", 737, 1314, 22, 700);
    label(ctx, "JAN - DEC", 737, 1347, 24, 700, muted);
  }
  if (design.kind === "share") { drawShareDetails(ctx, scene.activities[0], palette, progress[0] ?? 0, design.footer); return; }
  ctx.strokeStyle = dark ? muted : "#926345"; ctx.beginPath(); ctx.moveTo(64, 1440); ctx.lineTo(1016, 1440); ctx.stroke();
  const pace = averagePace(scene.activities, progress);
  const columns: [number, string, string][] = [
    [64, "DISTANCE", sum.distanceM === null ? "N/A" : `${(sum.distanceM / 1000).toLocaleString("id-ID", { maximumFractionDigits: 2 })} km`],
    [303, "DURATION", duration(sum.durationSec)],
    [542, "ELEVATION", sum.gainM === null ? "N/A" : `${Math.round(sum.gainM).toLocaleString("id-ID")} m`],
    [781, pace.partial ? "AVG PACE*" : "AVG PACE", pace.value],
  ];
  for (const [x, title, value] of columns) {
    label(ctx, title, x, 1488, 20, 700, muted, 220);
    label(ctx, value, x, 1537, 28, 700, palette.other, 220);
  }
  ctx.strokeStyle = dark ? muted : "#b88663"; ctx.beginPath(); ctx.moveTo(64, 1610); ctx.lineTo(1016, 1610); ctx.stroke();
  ctx.beginPath(); ctx.arc(72, 1658, 8, 0, Math.PI * 2); ctx.fillStyle = palette.run; ctx.fill();
  label(ctx, design.footer, 94, 1670, 34, 700, palette.other, 910);
}
