// Parser + pengambil data kesehatan dari tool MCP COROS.
import { unescapeText } from "./parsers";

const after = (line: string, key: string): string | null => {
  const i = line.indexOf(key);
  return i < 0 ? null : line.slice(i + key.length).trim();
};

export function num(value: string): number {
  const match = value.match(/-?\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : 0;
}

/** "1:02:03", "7h 30m", "45m", "3600" -> detik */
export function durSec(value: string): number {
  const s = value.trim();
  if (!s) return 0;
  if (s.includes(":")) {
    const parts = s
      .split(":")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter((n) => Number.isFinite(n));
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
    return 0;
  }
  let total = 0;
  const re = /(\d+)\s*([a-z]+)/g;
  for (const m of s.toLowerCase().matchAll(re)) {
    const v = Number(m[1]);
    const unit = m[2];
    if (["h", "hr", "hrs", "hour", "hours"].includes(unit)) total += v * 3600;
    else if (["m", "min", "mins", "menit"].includes(unit)) total += v * 60;
    else if (["s", "sec", "secs"].includes(unit)) total += v;
  }
  return total || num(s);
}

export function fitness(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    const vo2 = after(line, "VO2max:");
    if (vo2 !== null) out.vo2max = num(vo2);
    const level = after(line, "Running Level:");
    if (level !== null) out.running_level = num(level);
    const threshold = after(line, "Threshold Pace:");
    if (threshold !== null) out.threshold_pace_sec = durSec(threshold.replace(/\/km/gi, ""));
    const predictions: Record<string, string> = {
      "5 km Prediction:": "predict_5k_sec",
      "10 km Prediction:": "predict_10k_sec",
      "Half Marathon Prediction:": "predict_hm_sec",
      "Marathon Prediction:": "predict_marathon_sec",
    };
    for (const [key, field] of Object.entries(predictions)) {
      const v = after(line, key);
      if (v !== null) out[field] = durSec(v);
    }
  }
  return out;
}

export function recovery(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    if (line.startsWith("Recovery:")) {
      const v = after(line, "Recovery:");
      if (v !== null) out.recovery_pct = num(v);
    }
    const level = after(line, "Level:");
    if (level !== null) out.level = level;
    const full = after(line, "Estimated Full Recovery:");
    if (full !== null) out.full_recovery_sec = durSec(full);
  }
  return out;
}

export function trainingLoad(text: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(line)) {
      out.push({ date: line });
      continue;
    }
    const cur = out[out.length - 1];
    if (!cur) continue;
    const comment = after(line, "Comment:");
    if (comment !== null) {
      cur.comment = comment;
      continue;
    }
    const short = after(line, "Short-Term Load:");
    if (short !== null) {
      cur.short_load = num(short);
      continue;
    }
    const long = after(line, "Long-Term Load:");
    if (long !== null) {
      cur.long_load = num(long);
      continue;
    }
    const ratio = after(line, "Load Ratio:");
    if (ratio !== null) cur.ratio = num(ratio);
  }
  return out;
}

export function dailyHealth(text: string) {
  let rhr: number | null = null;
  let hrvBaseline: number | null = null;
  const days: Array<Record<string, unknown>> = [];

  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    const r = after(line, "Resting HR:");
    if (r !== null) rhr = num(r);
    const hb = after(line, "HRV Baseline:");
    if (hb !== null) hrvBaseline = num(hb);

    if (line.startsWith("--- ") && line.endsWith(" ---")) {
      const digits = line.replace(/-/g, "").trim();
      if (digits.length === 8) {
        days.push({ date: `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}` });
      }
      continue;
    }
    const cur = days[days.length - 1];
    if (!cur) continue;
    for (const segment of line.split("|")) {
      const part = segment.trim();
      const colon = part.indexOf(":");
      if (colon < 0) continue;
      const key = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();
      switch (key) {
        case "steps":
          cur.steps = num(value);
          break;
        case "calories":
          cur.calories = num(value);
          break;
        case "exercise":
          cur.exercise_sec = durSec(value);
          break;
        case "stress":
          cur.stress = num(value);
          break;
        case "total":
          cur.sleep_total_sec = durSec(value);
          break;
        case "deep":
          cur.deep_sec = durSec(value);
          break;
        case "light":
          cur.light_sec = durSec(value);
          break;
        case "rem":
          cur.rem_sec = durSec(value);
          break;
        case "awake":
          cur.awake_sec = durSec(value);
          break;
        case "sleep hr": {
          const avg = after(value, "Avg");
          if (avg !== null) cur.sleep_hr_avg = num(avg);
          break;
        }
        default:
          break;
      }
    }
  }
  return { rhr, hrv_baseline: hrvBaseline, days };
}

export function sleepOverview(text: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(line)) {
      out.push({ date: line });
      continue;
    }
    const cur = out[out.length - 1];
    if (!cur) continue;
    const fields: Array<[string, string, "num" | "dur"]> = [
      ["Sleep Score:", "score", "num"],
      ["Daily Sleep:", "total_sec", "dur"],
      ["Deep Sleep Ratio:", "deep_pct", "num"],
      ["Light Sleep Ratio:", "light_pct", "num"],
      ["REM Ratio:", "rem_pct", "num"],
      ["Awake Time:", "awake_sec", "dur"],
      ["Naps Total (asleep):", "naps_sec", "dur"],
    ];
    for (const [key, field, kind] of fields) {
      const v = after(line, key);
      if (v !== null) {
        cur[field] = kind === "num" ? num(v) : durSec(v);
        break;
      }
    }
  }
  return out;
}

export function sleepHrv(text: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    if (line.length === 11 && line.endsWith(":")) {
      out.push({ date: line.slice(0, 10) });
      continue;
    }
    const cur = out[out.length - 1];
    if (!cur) continue;
    const hrv = after(line, "HRV Avg:");
    if (hrv !== null) {
      cur.hrv = num(hrv);
      const split = hrv.includes("\u2014") ? hrv.split("\u2014") : null;
      if (split && split[1]) cur.assessment = split[1].trim();
      continue;
    }
    const range = after(line, "Normal Range:");
    if (range !== null) {
      const parts = range
        .split("-")
        .map((p) => num(p))
        .filter((n) => n > 0);
      if (parts.length >= 2) {
        cur.normal_low = parts[0];
        cur.normal_high = parts[1];
      }
      continue;
    }
    const baseline = after(line, "Baseline:");
    if (baseline !== null) cur.baseline = num(baseline);
  }
  return out;
}

export function dailyHr(text: string): Array<{ date: string; bpm: number }> {
  const out: Array<{ date: string; bpm: number }> = [];
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const date = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (rest.toLowerCase().includes("no data")) continue;
    out.push({ date, bpm: num(rest) });
  }
  return out;
}

export function stress(text: string): Array<{ date: string; stress: number }> {
  const out: Array<{ date: string; stress: number }> = [];
  for (const raw of unescapeText(text).split("\n")) {
    const line = raw.trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const date = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (rest.toLowerCase().includes("no data")) continue;
    out.push({ date, stress: num(rest) });
  }
  return out;
}
