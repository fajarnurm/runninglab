import type { RecapActivity } from "./recap.ts";
import type { RecapPalette } from "./recapFlight.ts";
import { currentPace, kilometreSplits, paceText, type Split } from "./recapSplits.ts";

const cache = new WeakMap<RecapActivity, Split[]>();
function splitsFor(activity: RecapActivity) {
  let splits = cache.get(activity);
  if (!splits) { splits = kilometreSplits(activity.track ?? []); cache.set(activity, splits); }
  return splits;
}
function label(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, weight = 600) {
  ctx.font = weight + ' ' + size + 'px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = color; ctx.fillText(s, x, y);
}
function duration(seconds: number | null) {
  if (seconds === null) return "N/A";
  const s = Math.round(seconds);
  return Math.floor(s / 3600) + "h " + String(Math.floor(s / 60) % 60).padStart(2, "0") + "m " + String(s % 60).padStart(2, "0") + "s";
}

export function drawShareDetails(ctx: CanvasRenderingContext2D, activity: RecapActivity | undefined, palette: RecapPalette, progress: number, footer: string) {
  if (!activity) return;
  const p = Math.max(0, Math.min(1, progress));
  const splits = splitsFor(activity);
  const total = splits.reduce((sum, s) => sum + s.metres, 0);
  const visible = total * p;
  ctx.save(); ctx.textAlign = "left";
  ctx.strokeStyle = palette.other; ctx.globalAlpha = .35;
  ctx.beginPath(); ctx.moveTo(64, 1435); ctx.lineTo(1016, 1435); ctx.stroke(); ctx.globalAlpha = 1;
  const metrics = [
    ["DURATION", duration(activity.durationSec === null ? null : activity.durationSec * p)],
    ["ELEVATION", activity.gainM === null ? "N/A" : Math.round(activity.gainM * p) + " m"],
    ["AVG PACE", activity.distanceM && activity.durationSec ? paceText(activity.durationSec, activity.distanceM) : "N/A"],
    ["CURRENT PACE", currentPace(activity, p)],
  ];
  metrics.forEach(([title, value], i) => {
    const x = 64 + i * 238;
    label(ctx, title, x, 1468, 19, palette.other, 700);
    label(ctx, value, x, 1501, 24, palette.other, 700);
  });
  label(ctx, "KM SPLITS", 64, 1542, 24, palette.run, 700);
  if (!splits.length) {
    const recordedMetres = Math.max(0, ...((activity.track ?? []).map(segment => segment.at(-1)?.m ?? 0)));
    label(ctx, recordedMetres > 0 && recordedMetres < 100 ? "Split di bawah 0,1 km disembunyikan" : "Split belum tersedia karena data waktu atau jarak tidak tersedia", 64, 1590, 23, palette.other);
  } else {
    const pageSize = 48;
    const pageCount = Math.ceil(splits.length / pageSize);
    const page = Math.min(pageCount - 1, Math.floor(visible / (pageSize * 1000)));
    const pageSplits = splits.slice(page * pageSize, (page + 1) * pageSize);
    const columns = Math.min(4, Math.max(1, Math.ceil(pageSplits.length / 5)));
    const rows = pageSplits.length <= 20 ? Math.min(5, pageSplits.length) : Math.ceil(pageSplits.length / columns);
    if (pageCount > 1) label(ctx, (page + 1) + " / " + pageCount, 940, 1542, 18, palette.other);
    const width = 952 / columns, rowHeight = Math.min(37, 196 / rows);
    const font = Math.max(11, Math.min(21, Math.floor(rowHeight * .62), Math.floor(width / 13)));
    const validPaces = splits.filter(s => s.metres > 0).map(s => s.seconds / s.metres);
    const fastest = Math.min(...validPaces), slowest = Math.max(...validPaces);
    for (let col = 0; col < columns; col++) {
      const x = 64 + col * width, w = width - 12;
      const xs = [0, .22, .58, .80].map(v => x + v * w);
      ["KM", "PACE", "ELEV", "HR"].forEach((v, j) => label(ctx, v, xs[j], 1571, Math.max(10, font - 2), palette.other, 700));
      for (let row = 0; row < rows; row++) {
        const split = pageSplits[col * rows + row];
        if (!split || visible + .01 < Math.min(total, split.km * 1000)) continue;
        const y = 1577 + (row + 1) * rowHeight;
        const secKm = split.seconds / split.metres;
        const speed = slowest === fastest ? 1 : 1 - (secKm - fastest) / (slowest - fastest);
        const values = [String(split.km) + (split.metres < 999.5 ? "*" : ""),
          paceText(split.seconds, split.metres).replace(" /km", ""),
          split.elevation === null ? "-" : (Math.round(split.elevation) > 0 ? "+" : "") + Math.round(split.elevation),
          split.hr === null ? "-" : String(Math.round(split.hr))];
        values.forEach((v, j) => label(ctx, v, xs[j], y - 4, font, palette.other));
        ctx.fillStyle = palette.run; ctx.globalAlpha = .75;
        ctx.fillRect(xs[1], y - 2, Math.max(2, w * .30 * (.25 + .75 * Math.max(0, speed))), Math.max(1, Math.min(3, rowHeight * .08)));
        ctx.globalAlpha = 1;
      }
    }
  }
  label(ctx, footer, 64, 1807, 27, palette.run, 700);
  ctx.restore();
}
