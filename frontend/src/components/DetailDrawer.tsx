import { useEffect, useState } from "react";
import { api, fmtDuration, fmtPace } from "../api";
import type { Activity } from "../types";
import RouteMap, { type TrackPoint } from "./RouteMap";
import { ErrorBox, Loading } from "./ui";

type TrackState = {
  loading: boolean;
  points?: TrackPoint[];
  reason?: string;
  matchedFrom?: string;
  err?: string;
};

export default function DetailDrawer({ act, onClose }: { act: Activity; onClose: () => void }) {
  const [state, setState] = useState<TrackState>({ loading: !!act.label_id });
  const source = act.source ?? "coros";

  useEffect(() => {
    if (!act.label_id) {
      setState({ loading: false, reason: "This activity has no ID, so its track cannot be loaded." });
      return;
    }
    let alive = true;
    setState({ loading: true });
    api
      .track(act.label_id, source)
      .then((r) => {
        if (!alive) return;
        if (r.available && r.points && r.points.length > 1) {
          setState({ loading: false, points: r.points as TrackPoint[], matchedFrom: r.matched_from });
        } else {
          setState({ loading: false, reason: r.reason ?? "Track is unavailable for this activity." });
        }
      })
      .catch((e) => alive && setState({ loading: false, err: (e as Error).message }));
    return () => {
      alive = false;
    };
  }, [act.label_id, source]);

  const stravaId = source === "strava" ? (act.label_id ?? "").replace("strava-", "") : null;

  return (
    <div className="card" style={{ borderColor: "#2f6b57", marginTop: 4 }}>
      <div className="card-head">
        <h3>
          {act.sport} · {act.date} · {act.distance_km.toFixed(2)} km · {fmtDuration(act.duration_sec)} ·{" "}
          {fmtPace(act.pace_sec_per_km)}/km
        </h3>
        <button className="ghost" onClick={onClose}>
          Tutup
        </button>
      </div>

      <div className="grid-2" style={{ marginBottom: 12 }}>
        <div>
          <table className="compact">
            <tbody>
              <tr>
                <th>Distance</th>
                <td>{act.distance_km.toFixed(2)} km</td>
              </tr>
              <tr>
                <th>Duration</th>
                <td>{fmtDuration(act.duration_sec)}</td>
              </tr>
              <tr>
                <th>Average pace</th>
                <td>{fmtPace(act.pace_sec_per_km)}/km</td>
              </tr>
              <tr>
                <th>Average HR</th>
                <td>{act.avg_hr ?? "–"}</td>
              </tr>
              <tr>
                <th>Elevation gain</th>
                <td>{act.gain_m != null ? `${act.gain_m} m` : "–"}</td>
              </tr>
              <tr>
                <th>Source</th>
                <td>{source === "strava" ? "Strava" : "COROS"}</td>
              </tr>
            </tbody>
          </table>
          {stravaId && (
            <p style={{ fontSize: 12, marginBottom: 0 }}>
              <a href={`https://www.strava.com/activities/${stravaId}`} target="_blank" rel="noreferrer">
                Buka aktivitas di Strava
              </a>
            </p>
          )}
        </div>

        <div>
          {state.loading && <Loading label="Mengambil jalur GPS…" />}
          {state.err && <ErrorBox msg={state.err} />}
          {state.points && <RouteMap points={state.points} />}
          {state.reason && !state.loading && (
            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
              {state.reason}
            </p>
          )}
          {state.matchedFrom === "strava" && (
            <p className="muted" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
              Jalur diambil dari aktivitas Strava yang sama pada tanggal tersebut.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
