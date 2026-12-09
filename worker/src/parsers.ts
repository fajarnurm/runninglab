// Parser untuk keluaran teks tool MCP COROS.
import type { Activity } from "./store";

type Row = {
  label_id: string | null;
  sport_type: number;
  sport: string;
  date: string;
  distance_km: number;
  duration_sec: number;
  pace_sec_per_km: number;
  avg_hr: number | null;
  calories: number | null;
};

export function unescapeText(text: string): string {
  const t = text.trim();
  if (t.startsWith('"') && t.endsWith('"') && t.length > 1) {
    try {
      return JSON.parse(t) as string;
    } catch {
      return text;
    }
  }
  return text;
}

export function durationToSec(value: string): number {
  const parts = value
    .trim()
    .split(":")
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => Number.parseInt(p, 10))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

export function paceToSec(value: string): number {
  const clean = value.replace(/\/km/gi, "").trim();
  const sec = durationToSec(clean);
  return sec;
}

function takeNumber(value: string): number {
  const match = value.match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return 0;
  return Number(match[0].replace(",", "."));
}

function parseHeader(line: string): Row | null {
  const dot = line.indexOf(". ");
  if (dot <= 0) return null;
  const index = line.slice(0, dot);
  if (!/^\d+$/.test(index)) return null;
  const rest = line.slice(dot + 2);
  let split = rest.lastIndexOf("\u2014");
  if (split < 0) split = rest.lastIndexOf(" - ");
  if (split < 0) return null;
  const name = rest.slice(0, split).trim();
  const date = rest.slice(split + 1).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    label_id: null,
    sport_type: 0,
    sport: name,
    date,
    distance_km: 0,
    duration_sec: 0,
    pace_sec_per_km: 0,
    avg_hr: null,
    calories: null,
  };
}

export function parseRecords(text: string): Row[] {
  const cleaned = unescapeText(text);
  const rows: Row[] = [];
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const header = parseHeader(line);
    if (header) {
      rows.push(header);
      continue;
    }
    const row = rows[rows.length - 1];
    if (!row) continue;
    for (const segment of line.split("|")) {
      const part = segment.trim();
      const colon = part.indexOf(":");
      if (colon < 0) continue;
      const key = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();
      switch (key) {
        case "duration":
        case "workout time":
        case "moving time":
          row.duration_sec = durationToSec(value);
          break;
        case "distance":
          row.distance_km = takeNumber(value);
          break;
        case "average pace":
        case "avg pace":
          row.pace_sec_per_km = paceToSec(value);
          break;
        case "avg hr":
        case "average heart rate":
          row.avg_hr = Math.round(takeNumber(value));
          break;
        case "calories":
          row.calories = Math.round(takeNumber(value));
          break;
        case "labelid":
        case "label id":
          if (value) row.label_id = value;
          break;
        case "sporttype":
        case "sport type":
          row.sport_type = Number.parseInt(value, 10) || 0;
          break;
        default:
          break;
      }
    }
  }
  return rows;
}

export function toActivity(row: Row, userId: string): Activity | null {
  if (!row.label_id) return null;
  return {
    user_id: userId,
    source: "coros",
    label_id: row.label_id,
    sport_type: row.sport_type,
    date: row.date,
    sport: row.sport || "Aktivitas",
    distance_km: row.distance_km,
    duration_sec: row.duration_sec,
    pace_sec_per_km: row.pace_sec_per_km,
    avg_hr: row.avg_hr,
    calories: row.calories,
    gain_m: null,
    loss_m: null,
    elev_checked: 0,
    synced_at: new Date().toISOString().slice(0, 19).replace("T", " "),
  };
}
