import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, fmtHours, fmtPace } from "../api";
import type { Wellness } from "../types";
import { Card, Empty, ErrorBox, Loading, Stat } from "../components/ui";

export default function WellnessPage() {
  const [w, setW] = useState<Wellness | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    setErr(null);
    api
      .wellness()
      .then(setW)
      .catch((e) => setErr((e as Error).message));
  };
  useEffect(load, []);

  if (err) return <ErrorBox msg={err} onRetry={load} />;
  if (!w) return <Loading label="Mengambil data kesehatan dari COROS…" />;

  const short = (d: string) => d.slice(5);
  const sleep = w.sleep
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({
      date: short(s.date),
      deep: +((s.deep_pct ?? 0) * ((s.total_sec ?? 0) / 3600) / 100).toFixed(2),
      light: +((s.light_pct ?? 0) * ((s.total_sec ?? 0) / 3600) / 100).toFixed(2),
      rem: +((s.rem_pct ?? 0) * ((s.total_sec ?? 0) / 3600) / 100).toFixed(2),
      total: +((s.total_sec ?? 0) / 3600).toFixed(2),
      score: s.score && s.score > 0 ? s.score : null,
    }));
  const hrv = w.hrv
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((h) => ({ date: short(h.date), hrv: h.hrv, baseline: h.baseline, low: h.normal_low, high: h.normal_high, assess: h.assessment }));
  const rhr = w.rhr.slice().sort((a, b) => a.date.localeCompare(b.date)).map((r) => ({ date: short(r.date), bpm: r.bpm }));
  const load7 = w.load
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((l) => ({ date: short(l.date), short: l.short_load, long: l.long_load, ratio: l.ratio, comment: l.comment }));
  const stress = w.stress.slice().sort((a, b) => a.date.localeCompare(b.date)).map((s) => ({ date: short(s.date), stress: s.stress }));

  const f = w.fitness;
  const avgSleep = sleep.length ? sleep.reduce((a, b) => a + b.total, 0) / sleep.length : 0;
  const avgScore = sleep.filter((s) => s.score).reduce((a, b) => a + (b.score ?? 0), 0) / Math.max(1, sleep.filter((s) => s.score).length);
  const lastHrv = [...hrv].reverse().find((h) => h.hrv != null);
  const lastLoad = load7.at(-1);

  return (
    <div className="stack">
      <div className="grid grid-3">
        <Stat label="VO2max" value={f.vo2max?.toFixed(0) ?? "–"} unit="ml/kg/min" hint={`running level ${f.running_level?.toFixed(0) ?? "–"}`} tone={(f.vo2max ?? 0) >= 50 ? "good" : "neutral"} />
        <Stat label="Threshold pace" value={fmtPace(f.threshold_pace_sec ?? 0)} unit="/km" hint="ambang laktat" />
        <Stat label="Recovery" value={(w.recovery.recovery_pct ?? 0).toFixed(0)} unit="%" hint={`${w.recovery.level ?? "–"} · penuh ±${fmtHours(w.recovery.full_recovery_sec ?? 0)}`} tone={(w.recovery.recovery_pct ?? 0) >= 80 ? "good" : "warn"} />
        <Stat label="Tidur rata-rata" value={avgSleep.toFixed(1)} unit="jam" hint={`skor tidur ${avgScore.toFixed(0)}`} tone={avgSleep >= 7 ? "good" : "warn"} />
        <Stat label="HRV terakhir" value={lastHrv?.hrv?.toFixed(0) ?? "–"} unit="ms" hint={lastHrv ? `${lastHrv.assess ?? ""} · baseline ${lastHrv.baseline?.toFixed(0)}` : ""} />
        <Stat label="Load ratio" value={lastLoad?.ratio?.toFixed(2) ?? "–"} hint={lastLoad?.comment ?? ""} tone={(lastLoad?.ratio ?? 1) > 1.5 ? "bad" : (lastLoad?.ratio ?? 1) > 1.3 ? "warn" : "good"} />
      </div>

      {w.errors.length > 0 && (
        <Card title="Sebagian data tidak tersedia">
          <ul className="list">
            {w.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid-2">
        <Card title="Kualitas tidur (jam per stadium)">
          <div style={{ height: 260 }}>
            {sleep.length === 0 ? (
              <Empty>Tidak ada data tidur.</Empty>
            ) : (
              <ResponsiveContainer>
                <ComposedChart data={sleep}>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" stroke="#94a0bf" fontSize={11} />
                  <YAxis yAxisId="h" stroke="#94a0bf" fontSize={11} unit="j" />
                  <YAxis yAxisId="s" orientation="right" stroke="#94a0bf" fontSize={11} domain={[0, 100]} />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  <Bar yAxisId="h" dataKey="deep" stackId="a" fill="#3b82f6" name="Deep" radius={[0, 0, 0, 0]} />
                  <Bar yAxisId="h" dataKey="light" stackId="a" fill="#6366f1" name="Light" />
                  <Bar yAxisId="h" dataKey="rem" stackId="a" fill="#22d3a7" name="REM" radius={[6, 6, 0, 0]} />
                  <Line yAxisId="s" type="monotone" dataKey="score" stroke="#f5a524" strokeWidth={2} dot={false} name="Skor" />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="HRV vs baseline">
          <div style={{ height: 260 }}>
            {hrv.length === 0 ? (
              <Empty>Tidak ada data HRV.</Empty>
            ) : (
              <ResponsiveContainer>
                <ComposedChart data={hrv}>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" stroke="#94a0bf" fontSize={11} />
                  <YAxis stroke="#94a0bf" fontSize={11} unit=" ms" domain={["dataMin - 10", "dataMax + 10"]} />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  {lastHrv?.low && <ReferenceArea y1={lastHrv.low} y2={lastHrv.high} fill="#22d3a7" fillOpacity={0.08} />}
                  <Line type="monotone" dataKey="hrv" stroke="#22d3a7" strokeWidth={2.5} name="HRV" />
                  <Line type="monotone" dataKey="baseline" stroke="#94a0bf" strokeDasharray="4 4" dot={false} name="Baseline" />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="Resting heart rate">
          <div style={{ height: 240 }}>
            {rhr.length === 0 ? (
              <Empty>Tidak ada data RHR.</Empty>
            ) : (
              <ResponsiveContainer>
                <AreaChart data={rhr}>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" stroke="#94a0bf" fontSize={11} />
                  <YAxis stroke="#94a0bf" fontSize={11} domain={["dataMin - 5", "dataMax + 5"]} unit=" bpm" />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  <Area type="monotone" dataKey="bpm" stroke="#ef5d5d" fill="#4a1f1f" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="Training load (short vs long term)">
          <div style={{ height: 240 }}>
            {load7.length === 0 ? (
              <Empty>Tidak ada data load.</Empty>
            ) : (
              <ResponsiveContainer>
                <ComposedChart data={load7}>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" stroke="#94a0bf" fontSize={11} />
                  <YAxis stroke="#94a0bf" fontSize={11} />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  <Area type="monotone" dataKey="short" stroke="#4f8cff" fill="#1e2f56" name="Short-term" />
                  <Line type="monotone" dataKey="long" stroke="#f5a524" strokeWidth={2} dot={false} name="Long-term" />
                  <ReferenceLine y={0} stroke="#26304a" />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="Prediksi waktu lomba (COROS)">
          <table className="compact">
            <tbody>
              <tr>
                <td>5 km</td>
                <td className="num">{fmtHours(f.predict_5k_sec ?? 0)}</td>
                <td className="muted num">pace {fmtPace((f.predict_5k_sec ?? 0) / 5)}</td>
              </tr>
              <tr>
                <td>10 km</td>
                <td className="num">{fmtHours(f.predict_10k_sec ?? 0)}</td>
                <td className="muted num">pace {fmtPace((f.predict_10k_sec ?? 0) / 10)}</td>
              </tr>
              <tr>
                <td>Half marathon</td>
                <td className="num">{fmtHours(f.predict_hm_sec ?? 0)}</td>
                <td className="muted num">pace {fmtPace((f.predict_hm_sec ?? 0) / 21.0975)}</td>
              </tr>
              <tr>
                <td>Marathon</td>
                <td className="num">{fmtHours(f.predict_marathon_sec ?? 0)}</td>
                <td className="muted num">pace {fmtPace((f.predict_marathon_sec ?? 0) / 42.195)}</td>
              </tr>
            </tbody>
          </table>
        </Card>

        <Card title="Stress harian">
          <div style={{ height: 240 }}>
            {stress.length === 0 ? (
              <Empty>Tidak ada data stress.</Empty>
            ) : (
              <ResponsiveContainer>
                <BarChart data={stress}>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" stroke="#94a0bf" fontSize={11} />
                  <YAxis stroke="#94a0bf" fontSize={11} />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  <Bar dataKey="stress" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
