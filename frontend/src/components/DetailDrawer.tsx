import { useEffect, useState } from "react";
import { api, fmtDuration, fmtPace } from "../api";
import type { Activity } from "../types";
import { ErrorBox, Loading } from "./ui";

export default function DetailDrawer({ act, onClose }: { act: Activity; onClose: () => void }) {
  const [state, setState] = useState<{ loading: boolean; detail?: string; laps?: any; err?: string }>({
    loading: !!act.label_id,
  });

  useEffect(() => {
    if (!act.label_id) {
      setState({ loading: false, err: "Aktivitas ini tidak punya labelId dari MCP." });
      return;
    }
    let alive = true;
    api
      .detail(act.label_id, act.sport_type)
      .then((r) => alive && setState({ loading: false, detail: r.detail, laps: r.laps }))
      .catch((e) => alive && setState({ loading: false, err: (e as Error).message }));
    return () => {
      alive = false;
    };
  }, [act]);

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
      {state.loading && <Loading label="Mengambil detail dari COROS…" />}
      {state.err && <ErrorBox msg={state.err} />}
      {state.detail && (
        <div className="grid-2">
          <pre>{state.detail}</pre>
          <div>
            <h3 style={{ marginTop: 0 }}>Lap / segmen</h3>
            <pre style={{ maxHeight: 260 }}>{JSON.stringify(state.laps, null, 2).slice(0, 4000)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
