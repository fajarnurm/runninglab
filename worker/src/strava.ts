// Strava API v3: OAuth 2.0 dan pembacaan aktivitas (read-only).
import type { Activity } from "./store";

export type StravaToken = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  athlete?: string;
  athlete_id?: number;
};

const AUTH_URL = "https://www.strava.com/oauth/authorize";
const TOKEN_URL = "https://www.strava.com/oauth/token";
const API = "https://www.strava.com/api/v3";
export const SCOPE = "read,activity:read_all";

export function authorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    approval_prompt: "auto",
    scope: SCOPE,
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

function pickToken(json: any, previous?: StravaToken): StravaToken {
  const athlete = json?.athlete;
  const name = athlete
    ? `${athlete.firstname ?? ""} ${athlete.lastname ?? ""}`.trim()
    : undefined;
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? previous?.refresh_token ?? "",
    expires_at: Number(json.expires_at ?? 0),
    athlete: name || previous?.athlete,
    athlete_id: athlete?.id ?? previous?.athlete_id,
  };
}

export async function exchangeCode(
  clientId: string,
  clientSecret: string,
  code: string,
): Promise<StravaToken> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
    }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!json?.access_token) throw new Error(`Strava menolak kode: ${JSON.stringify(json)}`);
  return pickToken(json);
}

export async function refresh(
  clientId: string,
  clientSecret: string,
  token: StravaToken,
): Promise<StravaToken> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: token.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!json?.access_token) throw new Error(`refresh token Strava ditolak: ${JSON.stringify(json)}`);
  return pickToken(json, token);
}

export async function fetchActivities(
  accessToken: string,
  afterSec: number,
  maxPages = 10,
): Promise<any[]> {
  const out: any[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = `${API}/athlete/activities?after=${afterSec}&per_page=200&page=${page}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    const body: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Strava API ${res.status}: ${JSON.stringify(body)}`);
    const items: any[] = Array.isArray(body) ? body : [];
    if (items.length === 0) break;
    out.push(...items);
    if (items.length < 200) break;
  }
  return out;
}

export function sportCode(sport: string): number {
  switch (sport) {
    case "Run":
      return 100;
    case "VirtualRun":
      return 101;
    case "TrailRun":
      return 102;
    case "Ride":
    case "VirtualRide":
      return 200;
    case "WeightTraining":
      return 402;
    case "Walk":
    case "Hike":
      return 900;
    case "Swim":
      return 300;
    default:
      return 500;
  }
}

export function mapActivity(a: any, userId: string): Activity | null {
  const id = a?.id;
  if (!id) return null;
  const sport = a.sport_type ?? a.type ?? "Workout";
  const date = String(a.start_date_local ?? a.start_date ?? "").slice(0, 10);
  if (date.length !== 10) return null;
  const km = Number(a.distance ?? 0) / 1000;
  const sec = Number(a.moving_time ?? a.elapsed_time ?? 0);
  return {
    user_id: userId,
    source: "strava",
    label_id: `strava-${id}`,
    sport_type: sportCode(sport),
    date,
    sport,
    distance_km: Math.round(km * 100) / 100,
    duration_sec: sec,
    pace_sec_per_km: km > 0.05 ? Math.round(sec / km) : 0,
    avg_hr: a.average_heartrate ? Math.round(a.average_heartrate) : null,
    calories: a.calories ? Math.round(a.calories) : null,
    gain_m: a.total_elevation_gain ? Math.round(a.total_elevation_gain) : null,
    loss_m: null,
    elev_checked: 1,
    synced_at: new Date().toISOString().slice(0, 19).replace("T", " "),
  };
}

export type TrackResult = {
  available: true;
  points: Array<[number, number, number, number]>;
  distance_km: number;
  gain_m: number;
  source: string;
};

/** Ambil jalur GPS satu aktivitas. null bila Strava tidak menyimpan koordinat. */
export async function fetchStreams(
  accessToken: string,
  activityId: string,
): Promise<TrackResult | null> {
  const url =
    `${API}/activities/${activityId}/streams` +
    `?keys=latlng,altitude,distance,time&key_by_type=true`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return null;
  const body: any = await res.json().catch(() => null);
  const latlng: Array<[number, number]> | undefined = body?.latlng?.data;
  if (!Array.isArray(latlng) || latlng.length < 2) return null;

  const altitude: number[] | undefined = body?.altitude?.data;
  const distance: number[] | undefined = body?.distance?.data;
  const time: number[] | undefined = body?.time?.data;

  const points: Array<[number, number, number, number]> = [];
  for (let i = 0; i < latlng.length; i++) {
    const [lat, lon] = latlng[i];
    points.push([
      Math.round(lat * 1e6) / 1e6,
      Math.round(lon * 1e6) / 1e6,
      altitude?.[i] ?? 0,
      time?.[i] ?? 0,
    ]);
  }

  let gain = 0;
  if (altitude && altitude.length === points.length) {
    for (let i = 1; i < altitude.length; i++) {
      const d = altitude[i] - altitude[i - 1];
      if (d > 0.5) gain += d;
    }
  }

  const km = distance && distance.length ? distance[distance.length - 1] / 1000 : 0;
  return {
    available: true,
    points,
    distance_km: Math.round(km * 100) / 100,
    gain_m: Math.round(gain),
    source: "strava",
  };
}
