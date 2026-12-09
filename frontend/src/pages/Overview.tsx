import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, fmtDuration, fmtHours, fmtPace } from "../api";
import type { Activity, RunsResp, Wellness } from "../types";
import DetailDrawer from "../components/DetailDrawer";
import { Card, Empty, ErrorBox, Loading, Stat } from "../components/ui";

export default function Overview({ onGoto }: { onGoto: (page: string) => void }) {
  const [runs, setRuns] = useState<RunsResp | null>(null);
  const [well, setWell] = useState<Wellness | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Activity | null>(null);
  const [weekPick, setWeekPick] = useState<string | null>(null);

  const load = () => {
    setErr(null);
    Promise.all([api.runs("run", 56), api.wellness()])
      .then(([r, w]) => {
        setRuns(r);
        setWell(w);
      })
      .catch((e) => setErr((e as Error).message));
  };

  useEffect(load, []);

  if (err) return <ErrorBox msg={err} onRetry={load} />;
  if (!runs || !well) return <Loading label="Mengambil data COROS…" />;

  const hrvSorted = [...well.hrv].sort((a, b) => a.date.localeCompare(b.date));
  const rhrSorted = [...well.rhr].sort((a, b) => a.date.localeCompare(b.date));
  const lastHrv = [...hrvSorted].reverse().find((h) => h.hrv != null);
  const lastRhr = rhrSorted.at(-1);
  const rec = well.recovery.recovery_pct ?? 0;
  const avg28 = runs.weekly.slice(-4).reduce((a, b) => a + b.km, 0) / Math.max(1, runs.weekly.slice(-4).length);
  const lastWeek = runs.weekly.at(-1)?.km ?? 0;
  const ramp = avg28 > 0.5 ? ((lastWeek - avg28) / avg28) * 100 : 0;
  const weekly = runs.weekly.map((w) => ({ ...w, km: Math.round(w.km * 10) / 10 }));
  const shown = weekPick ? runs.rows.filter((r) => r.date >= weekStart(weekPick) && r.date <= weekEnd(weekPick)) : runs.rows.slice(0, 8);

  return (
    <div className="stack">
      <div className="grid grid-3">
        <Stat
          label="VO2max"
          value={well.fitness.vo2max?.toFixed(0) ?? "–"}
          unit="ml/kg/min"
          hint={`Running level ${well.fitness.running_level?.toFixed(0) ?? "–"} · ambang ${fmtPace(well.fitness.threshold_pace_sec ?? 0)}/km`}
          tone={(well.fitness.vo2max ?? 0) >= 50 ? "good" : "neutral"}
        />
        <Stat
          label="Recovery"
          value={rec.toFixed(0)}
          unit="%"
          hint={`${well.recovery.level ?? "–"} · penuh ±${fmtHours(well.recovery.full_recovery_sec ?? 0)}`}
          tone={rec >= 80 ? "good" : rec >= 50 ? "warn" : "bad"}
        />
        <Stat
          label="HRV semalam"
          value={lastHrv?.hrv?.toFixed(0) ?? "–"}
          unit="ms"
          hint={
            lastHrv
              ? `${lastHrv.assessment ?? "–"} · baseline ${lastHrv.baseline?.toFixed(0) ?? "–"} ms`
              : "belum ada data"
          }
          tone={(lastHrv?.hrv ?? 0) >= (lastHrv?.normal_low ?? 0) ? "good" : "warn"}
        />
        <Stat
          label="Resting HR"
          value={lastRhr?.bpm?.toFixed(0) ?? well.daily.rhr?.toFixed(0) ?? "–"}
          unit="bpm"
          hint="semakin rendah makin bugar"
        />
        <Stat
          label="Volume 7 hari"
          value={lastWeek.toFixed(1)}
          unit="km"
          hint={`rata-rata 4 minggu ${avg28.toFixed(1)} km · ${runs.weekly.at(-1)?.runs ?? 0} sesi`}
        />
        <Stat
          label="Perubahan volume"
          value={`${ramp > 0 ? "+" : ""}${ramp.toFixed(0)}%`}
          hint="ideal < +10% per minggu"
          tone={ramp > 25 ? "bad" : ramp > 10 ? "warn" : "good"}
        />
      </div>

      <div className="grid-2">
        <Card
          title="Volume lari mingguan"
          right={<span className="muted" style={{ fontSize: 12 }}>klik batang untuk filter</span>}
        >
          <div style={{ height: 250 }}>
            <ResponsiveContainer>
              <BarChart data={weekly} onClick={(e: any) => e?.activeLabel && setWeekPick(String(e.activeLabel))}>
                <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="week" stroke="#94a0bf" fontSize={11} />
                <YAxis stroke="#94a0bf" fontSize={11} unit=" km" />
                <Tooltip
                  contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }}
                  formatter={(v: number, _n, p: any) => [`${v} km · ${p.payload.runs} sesi`, "Jarak"]}
                />
                <Bar dataKey="km" radius={[6, 6, 0, 0]}>
                  {weekly.map((w) => (
                    <Cell key={w.week} fill={w.week === weekPick ? "#22d3a7" : "#3f6ad8"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card
          title={weekPick ? `Sesi minggu ${weekPick}` : "Aktivitas terbaru"}
          right={
            weekPick ? (
              <button className="ghost" onClick={() => setWeekPick(null)}>
                Reset
              </button>
            ) : (
              <button className="ghost" onClick={() => onGoto("runs")}>
                Lihat semua
              </button>
            )
          }
        >
          {shown.length === 0 ? (
            <Empty>Belum ada aktivitas pada rentang ini.</Empty>
          ) : (
            <table className="compact">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Jenis</th>
                  <th>Jarak</th>
                  <th>Durasi</th>
                  <th>Pace</th>
                  <th>HR</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => setSel(r)}>
                    <td>{r.date}</td>
                    <td className="muted">{r.sport}</td>
                    <td className="num">{r.distance_km ? r.distance_km.toFixed(2) + " km" : "–"}</td>
                    <td className="num">{fmtDuration(r.duration_sec)}</td>
                    <td className="num">{fmtPace(r.pace_sec_per_km)}</td>
                    <td className="num">{r.avg_hr ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {sel && <DetailDrawer act={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function weekStart(key: string) {
  const m = key.match(/^(\d{4})W(\d{2})$/);
  if (!m) return key;
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = (jan4.getUTCDay() + 6) % 7;
  const monday = new Date(jan4.getTime() - day * 86400000 + (week - 1) * 7 * 86400000);
  return monday.toISOString().slice(0, 10);
}

function weekEnd(key: string) {
  const s = new Date(weekStart(key) + "T00:00:00Z");
  s.setUTCDate(s.getUTCDate() + 6);
  return s.toISOString().slice(0, 10);
}
