import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, fmtHours, fmtPace } from "../api";
import type { TrendBucket } from "../types";
import { Card, Delta, Empty, ErrorBox, Loading, Segmented, Stat } from "../components/ui";

type Metric = "km" | "seconds" | "avg_pace_sec" | "avg_hr" | "runs" | "gain_m";

const METRICS: { value: Metric; label: string }[] = [
  { value: "km", label: "Jarak" },
  { value: "seconds", label: "Durasi" },
  { value: "avg_pace_sec", label: "Pace" },
  { value: "avg_hr", label: "HR" },
  { value: "runs", label: "Sesi" },
  { value: "gain_m", label: "Elevasi" },
];

export default function Trends() {
  const [gran, setGran] = useState("week");
  const [kind, setKind] = useState("run");
  const [metric, setMetric] = useState<Metric>("km");
  const [buckets, setBuckets] = useState<TrendBucket[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    setErr(null);
    setBuckets(null);
    const periods = gran === "year" ? 10 : gran === "month" ? 24 : gran === "day" ? 30 : 26;
    api
      .trends(gran, kind, periods)
      .then((r) => setBuckets(r.buckets))
      .catch((e) => setErr((e as Error).message));
  };
  useEffect(load, [gran, kind]);

  const data = (buckets ?? []).map((b) => ({
    ...b,
    label: gran === "week" ? b.key.replace(/^\d{4}/, "") : gran === "day" ? b.key.slice(5) : b.key,
    display:
      metric === "seconds"
        ? Math.round(b.seconds / 3600)
        : metric === "km"
          ? +b.km.toFixed(1)
          : metric === "avg_pace_sec"
            ? Math.round(b.avg_pace_sec)
            : metric === "avg_hr"
              ? Math.round(b.avg_hr)
              : metric === "gain_m"
                ? Math.round(b.gain_m ?? 0)
                : b.runs,
  }));

  const last = buckets?.at(-1);
  const prev = buckets?.at(-2);
  const delta = (k: keyof TrendBucket) => {
    if (!last || !prev) return 0;
    const a = Number(last[k]);
    const b = Number(prev[k]);
    return b ? ((a - b) / b) * 100 : 0;
  };

  const unit =
    metric === "km"
      ? " km"
      : metric === "seconds"
        ? " jam"
        : metric === "avg_pace_sec"
          ? " s/km"
          : metric === "avg_hr"
            ? " bpm"
            : metric === "gain_m"
              ? " m"
              : "";

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <Segmented
          value={gran}
          onChange={setGran}
          options={[
            { value: "day", label: "Harian" },
            { value: "week", label: "Mingguan" },
            { value: "month", label: "Bulanan" },
            { value: "year", label: "Tahunan" },
          ]}
        />
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: "run", label: "Semua lari" },
            { value: "road", label: "Lari" },
            { value: "trail", label: "Trail" },
            { value: "all", label: "Semua" },
          ]}
        />
      </div>

      {err && <ErrorBox msg={err} onRetry={load} />}
      {!buckets && !err && <Loading />}

      {buckets && last && (
        <>
          <div className="grid grid-3">
            <Stat
              label={`Jarak ${gran === "day" ? "hari" : gran === "week" ? "minggu" : gran === "month" ? "bulan" : "tahun"} ini`}
              value={last.km.toFixed(1)}
              unit="km"
              hint={<Delta value={delta("km")} />}
            />
            <Stat label="Sesi" value={last.runs} unit="aktivitas" hint={<Delta value={delta("runs")} />} />
            <Stat label="Durasi" value={fmtHours(last.seconds)} hint={<Delta value={delta("seconds")} />} />
            <Stat
              label="Pace rata-rata"
              value={fmtPace(last.avg_pace_sec)}
              unit="/km"
              hint={<Delta value={delta("avg_pace_sec")} invert />}
            />
            <Stat label="HR rata-rata" value={last.avg_hr ? last.avg_hr.toFixed(0) : "–"} unit="bpm" />
            <Stat label="Total periode" value={buckets.length} unit="bucket" hint="riwayat tersedia" />
          </div>

          <div className="row" style={{ justifyContent: "space-between" }}>
            <Segmented value={metric} onChange={setMetric} options={METRICS} />
            <span className="muted" style={{ fontSize: 12 }}>
              pace lebih rendah = lebih cepat
            </span>
          </div>

          <Card title={`Tren ${METRICS.find((m) => m.value === metric)?.label}`}>
            <div style={{ height: 300 }}>
              <ResponsiveContainer>
                {metric === "avg_pace_sec" ? (
                  <AreaChart data={data}>
                    <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" stroke="#94a0bf" fontSize={11} />
                    <YAxis stroke="#94a0bf" fontSize={11} reversed domain={["dataMin - 20", "dataMax + 20"]} unit={unit} />
                    <Tooltip
                      contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }}
                      formatter={(v: number) => [fmtPace(v) + "/km", "Pace"]}
                    />
                    <Area type="monotone" dataKey="display" stroke="#22d3a7" fill="#134e3f" strokeWidth={2} />
                  </AreaChart>
                ) : metric === "avg_hr" ? (
                  <ComposedChart data={data}>
                    <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" stroke="#94a0bf" fontSize={11} />
                    <YAxis stroke="#94a0bf" fontSize={11} unit={unit} domain={["dataMin - 5", "dataMax + 5"]} />
                    <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                    <Bar dataKey="display" fill="#f5a524" radius={[6, 6, 0, 0]} />
                  </ComposedChart>
                ) : (
                  <BarChart data={data}>
                    <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" stroke="#94a0bf" fontSize={11} />
                    <YAxis stroke="#94a0bf" fontSize={11} unit={unit} />
                    <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                    <Bar dataKey="display" fill="#4f8cff" radius={[6, 6, 0, 0]} />
                    <Line type="monotone" dataKey="display" stroke="#22d3a7" dot={false} />
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          </Card>

          <Card title="Tabel per periode">
            <table className="compact">
              <thead>
                <tr>
                  <th>{gran === "day" ? "Tanggal" : gran === "week" ? "Minggu" : gran === "month" ? "Bulan" : "Tahun"}</th>
                  <th>Sesi</th>
                  <th>Jarak</th>
                  <th>Durasi</th>
                  <th>Pace</th>
                  <th>HR</th>
                </tr>
              </thead>
              <tbody>
                {[...buckets].reverse().map((b) => (
                  <tr key={b.key}>
                    <td>{b.key}</td>
                    <td className="num">{b.runs}</td>
                    <td className="num">{b.km.toFixed(1)} km</td>
                    <td className="num">{fmtHours(b.seconds)}</td>
                    <td className="num">{fmtPace(b.avg_pace_sec)}</td>
                    <td className="num">{b.avg_hr ? b.avg_hr.toFixed(0) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {buckets.length === 0 && <Empty>Belum ada data pada rentang ini.</Empty>}
          </Card>
        </>
      )}
    </div>
  );
}
