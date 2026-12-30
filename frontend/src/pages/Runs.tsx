import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmtDuration, fmtHours, fmtPace, KIND_LABEL } from "../api";
import type { Activity, RunsResp } from "../types";
import DetailDrawer from "../components/DetailDrawer";
import { Card, Empty, ErrorBox, Loading, Segmented, Stat } from "../components/ui";

type SortKey = "date" | "distance_km" | "duration_sec" | "pace_sec_per_km" | "avg_hr";

export default function Runs() {
  const [kind, setKind] = useState("run");
  const [days, setDays] = useState("90");
  const [data, setData] = useState<RunsResp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Activity | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "date", dir: -1 });
  const [q, setQ] = useState("");

  const load = () => {
    setErr(null);
    api
      .runs(kind, Number(days))
      .then(setData)
      .catch((e) => setErr((e as Error).message));
  };
  useEffect(load, [kind, days]);

  const rows = useMemo(() => {
    if (!data) return [];
    let r = data.rows.filter((a) => !q || a.sport.toLowerCase().includes(q.toLowerCase()) || a.date.includes(q));
    r = [...r].sort((a, b) => {
      const av = (a as any)[sort.key] ?? 0;
      const bv = (b as any)[sort.key] ?? 0;
      return av > bv ? sort.dir : av < bv ? -sort.dir : 0;
    });
    return r;
  }, [data, sort, q]);

  const s = data?.summary;

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: "run", label: "All runs" },
            { value: "road", label: "Run" },
            { value: "trail", label: "Trail" },
            { value: "indoor", label: "Treadmill" },
            { value: "all", label: "Semua" },
          ]}
        />
        <Segmented
          value={days}
          onChange={setDays}
          options={[
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
            { value: "180", label: "6 months" },
            { value: "365", label: "1 year" },
          ]}
        />
      </div>

      {err && <ErrorBox msg={err} onRetry={load} />}
      {!data && !err && <Loading />}

      {s && (
        <>
          <div className="grid grid-3">
            <Stat label="Sessions" value={s.runs} unit="activities" hint={`${KIND_LABEL[kind]} · ${days} day`} />
            <Stat label="Total distance" value={s.km.toFixed(1)} unit="km" hint={`longest ${s.longest_km.toFixed(1)} km`} />
            <Stat label="Total duration" value={fmtHours(s.total_seconds)} hint="cumulative time" />
            <Stat label="Average pace" value={fmtPace(s.avg_pace_sec)} unit="/km" hint="from sessions with pace data" />
            <Stat label="Average HR" value={s.avg_hr ? s.avg_hr.toFixed(0) : "–"} unit="bpm" />
            <Stat label="Average per activity" value={s.runs ? (s.km / s.runs).toFixed(1) : "–"} unit="km" />
            <Stat
              label="Total elevation"
              value={s.sessions_with_elevation ? Math.round(s.total_gain_m) : "–"}
              unit="m"
              hint={s.sessions_with_elevation ? `from ${s.sessions_with_elevation} sessions` : "complete this in Connections"}
              tone="warn"
            />
          </div>

          <Card title="Weekly volume">
            <div style={{ height: 200 }}>
              <ResponsiveContainer>
                <BarChart data={data!.weekly.map((w) => ({ ...w, km: +w.km.toFixed(1) }))}>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="week" stroke="#94a0bf" fontSize={11} />
                  <YAxis stroke="#94a0bf" fontSize={11} unit=" km" />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  <Bar dataKey="km" fill="#4f8cff" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card
            title={`Activities (${rows.length})`}
            right={
              <input
                placeholder="Search type or date…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                style={{ width: 190 }}
              />
            }
          >
            {rows.length === 0 ? (
              <Empty>No data yet. Run a sync from Connections.</Empty>
            ) : (
              <table className="compact">
                <thead>
                  <tr>
                    <th onClick={() => setSort({ key: "date", dir: sort.key === "date" && sort.dir === -1 ? 1 : -1 })} style={{ cursor: "pointer" }}>
                      Tanggal {sort.key === "date" ? (sort.dir === -1 ? "↓" : "↑") : ""}
                    </th>
                    <th>Type</th>
                    <th onClick={() => setSort({ key: "distance_km", dir: sort.key === "distance_km" && sort.dir === -1 ? 1 : -1 })} style={{ cursor: "pointer" }}>
                      Distance {sort.key === "distance_km" ? (sort.dir === -1 ? "↓" : "↑") : ""}
                    </th>
                    <th onClick={() => setSort({ key: "duration_sec", dir: sort.key === "duration_sec" && sort.dir === -1 ? 1 : -1 })} style={{ cursor: "pointer" }}>
                      Duration {sort.key === "duration_sec" ? (sort.dir === -1 ? "↓" : "↑") : ""}
                    </th>
                    <th onClick={() => setSort({ key: "pace_sec_per_km", dir: sort.key === "pace_sec_per_km" && sort.dir === -1 ? 1 : -1 })} style={{ cursor: "pointer" }}>
                      Pace {sort.key === "pace_sec_per_km" ? (sort.dir === -1 ? "↓" : "↑") : ""}
                    </th>
                    <th onClick={() => setSort({ key: "avg_hr", dir: sort.key === "avg_hr" && sort.dir === -1 ? 1 : -1 })} style={{ cursor: "pointer" }}>
                      HR {sort.key === "avg_hr" ? (sort.dir === -1 ? "↓" : "↑") : ""}
                    </th>
                    <th>Elevation</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="clickable" onClick={() => setSel(r)}>
                      <td>{r.date}</td>
                      <td className="muted">{r.sport}</td>
                      <td className="num">{r.distance_km ? r.distance_km.toFixed(2) + " km" : "–"}</td>
                      <td className="num">{fmtDuration(r.duration_sec)}</td>
                      <td className="num">{fmtPace(r.pace_sec_per_km)}</td>
                      <td className="num">{r.avg_hr ?? "–"}</td>
                      <td className="num grade-up">{r.gain_m != null ? `+${r.gain_m} m` : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}

      {sel && <DetailDrawer act={sel} onClose={() => setSel(null)} />}
    </div>
  );
}
