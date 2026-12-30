import { useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, fmtDuration, fmtHours, fmtPace } from "../api";
import type { RouteOut } from "../types";
import { Badge, Card, Empty, ErrorBox, Loading, Stat } from "../components/ui";

const MAX_POINTS = 15000;

/** Baca GPS points dari GPX di browser, lalu jarangkan agar payload tetap kecil. */
function parseGpxPoints(xml: string): number[][] {
  const pts: number[][] = [];
  const block = /<trkpt([^>]*)>([\s\S]*?)<\/trkpt>/g;
  let m: RegExpExecArray | null;
  while ((m = block.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const lat = Number((attrs.match(/lat="([-\d.]+)"/) ?? [])[1]);
    const lon = Number((attrs.match(/lon="([-\d.]+)"/) ?? [])[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleRaw = (body.match(/<ele>([-\d.]+)<\/ele>/) ?? [])[1];
    const timeRaw = (body.match(/<time>([^<]+)<\/time>/) ?? [])[1];
    const ele = eleRaw ? Number(eleRaw) : 0;
    const t = timeRaw ? Math.floor(new Date(timeRaw).getTime() / 1000) : 0;
    pts.push([lat, lon, Number.isFinite(ele) ? ele : 0, Number.isFinite(t) ? t : 0]);
  }
  if (pts.length <= MAX_POINTS) return pts;
  const stride = Math.ceil(pts.length / MAX_POINTS);
  const out: number[][] = [];
  for (let i = 0; i < pts.length; i += stride) out.push(pts[i]);
  const last = pts[pts.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

export default function RoutePage() {
  const [gpx, setGpx] = useState<string>("");
  const [pointCount, setPointCount] = useState(0);
  const [name, setName] = useState<string>("");
  const [target, setTarget] = useState<string>("");
  const [paceTarget, setPaceTarget] = useState<string>("");
  const [out, setOut] = useState<RouteOut | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hot, setHot] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const readFile = (f: File) => {
    setName(f.name);
    setErr(null);
    const r = new FileReader();
    r.onload = () => {
      const text = String(r.result ?? "");
      setGpx(text);
      setPointCount(parseGpxPoints(text).length);
    };
    r.readAsText(f);
  };

  const analyse = async () => {
    setErr(null);
    setBusy(true);
    setOut(null);
    try {
      const targetSec = target
        ? target
            .split(":")
            .map(Number)
            .reduce((a, b) => a * 60 + b, 0)
        : undefined;
      const paceSec = paceTarget
        ? paceTarget
            .split(":")
            .map(Number)
            .reduce((a, b) => a * 60 + b, 0)
        : undefined;
      // Kirim titik ringkas (bukan XML mentah) supaya file besar tetap lolos batas body server.
      const pts = parseGpxPoints(gpx);
      if (pts.length < 10) {
        throw new Error(
          "No GPS points found. Make sure the .gpx file contains <trkpt> elements.",
        );
      }
      setPointCount(pts.length);
      const res = await api.analyseRoute({
        points: pts,
        target_sec: targetSec || undefined,
        target_pace: paceSec || undefined,
      });
      setOut(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Widget
        gpx={gpx}
        name={name}
        pointCount={pointCount}
        hot={hot}
        setHot={setHot}
        readFile={readFile}
        fileRef={fileRef}
        target={target}
        setTarget={setTarget}
        paceTarget={paceTarget}
        setPaceTarget={setPaceTarget}
        busy={busy}
        analyse={analyse}
      />

      {err && <ErrorBox msg={err} onRetry={analyse} />}
      {busy && <Loading label="Analyzing route…" />}

      {out && (
        <>
          <div className="grid grid-3">
            <Stat label="Distance" value={out.route.distance_km.toFixed(2)} unit="km" hint={`${out.route.points} GPS points`} />
            <Stat label="Elevation gain" value={Math.round(out.route.gain_m)} unit="m" hint={`descent ${Math.round(out.route.loss_m)} m`} tone="warn" />
            <Stat label="Elevation" value={`${Math.round(out.route.min_ele)}–${Math.round(out.route.max_ele)}`} unit="m" hint="min–max" />
            <Stat label="Recorded duration" value={fmtHours(out.route.duration_sec)} hint={`pace ${fmtPace(out.route.avg_pace_sec)}/km`} />
            <Stat label="Target average pace" value={fmtPace(out.strategy.base_pace_sec)} unit="/km" hint="strategy baseline" />
            <Stat label="Estimated total" value={fmtDuration(out.strategy.estimated_total_sec)} hint="adjusted for each kilometer’s grade" tone="good" />
          </div>

          <Card title="Elevation profile">
            <div style={{ height: 260 }}>
              <ResponsiveContainer>
                <AreaChart data={out.route.profile.map(([km, ele]) => ({ km, ele }))}>
                  <defs>
                    <linearGradient id="eleGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#22d3a7" stopOpacity={0.65} />
                      <stop offset="100%" stopColor="#22d3a7" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#26304a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="km" stroke="#94a0bf" fontSize={11} unit=" km" />
                  <YAxis stroke="#94a0bf" fontSize={11} unit=" m" domain={["dataMin - 20", "dataMax + 20"]} />
                  <Tooltip contentStyle={{ background: "#141a2e", border: "1px solid #26304a", borderRadius: 10 }} />
                  <Area type="monotone" dataKey="ele" stroke="#22d3a7" fill="url(#eleGrad)" strokeWidth={2} />
                  <ReferenceLine y={(out.route.min_ele + out.route.max_ele) / 2} stroke="#4f8cff" strokeDasharray="4 4" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid-2">
            <Card title="Splits per km">
              <table className="compact">
                <thead>
                  <tr>
                    <th>Km</th>
                    <th>Ascent</th>
                    <th>Descent</th>
                    <th>Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {out.route.splits.map((s) => (
                    <tr key={s.km}>
                      <td>{s.km}</td>
                      <td className="num grade-up">+{Math.round(s.gain_m)} m</td>
                      <td className="num grade-down">-{Math.round(s.loss_m)} m</td>
                      <td className={`num ${s.grade_pct > 2 ? "grade-up" : s.grade_pct < -2 ? "grade-down" : ""}`}>
                        {s.grade_pct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            <Card title="Key climbs">
              {out.route.climbs.length === 0 ? (
                <Empty>No continuous climbs of 600 m or more.</Empty>
              ) : (
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Km</th>
                      <th>Ascent</th>
                      <th>Average grade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {out.route.climbs.map((c, i) => (
                      <tr key={i}>
                        <td>
                          {c.start_km}–{c.end_km}
                        </td>
                        <td className="num">+{Math.round(c.gain_m)} m</td>
                        <td className="num grade-up">{c.avg_grade_pct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          <Card
            title="Strategi pacing"
            right={<Badge tone="ok">target {fmtPace(out.strategy.base_pace_sec)}/km</Badge>}
          >
            <table className="compact">
              <thead>
                <tr>
                  <th>Km</th>
                  <th>Grade</th>
                  <th>Pace</th>
                  <th>Cumulative</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {out.strategy.splits.map((s) => (
                  <tr key={s.km}>
                    <td>{s.km}</td>
                    <td className={s.grade_pct > 1.5 ? "grade-up" : s.grade_pct < -3 ? "grade-down" : ""}>
                      {s.grade_pct.toFixed(1)}%
                    </td>
                    <td className="num">{fmtPace(s.pace_sec)}</td>
                    <td className="num">{fmtDuration(s.cumulative_sec)}</td>
                    <td className="muted">{s.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="grid-2">
            <Card title="Nutrisi & hidrasi">
              <div className="pill-row" style={{ marginBottom: 10 }}>
                <Badge tone="ok">{out.strategy.nutrition.carbs_g_per_hour} g carbs/hour</Badge>
                <Badge tone="ok">{out.strategy.nutrition.fluid_ml_per_hour} ml/hour</Badge>
                <Badge tone="ok">{out.strategy.nutrition.sodium_mg_per_hour} mg sodium/hour</Badge>
              </div>
              <p className="muted">{out.strategy.nutrition.note}</p>
            </Card>
            <Card title="Race pacing guidelines">
              <ul className="list">
                {out.strategy.pacing_rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Widget(p: {
  gpx: string;
  name: string;
  pointCount: number;
  hot: boolean;
  setHot: (v: boolean) => void;
  readFile: (f: File) => void;
  fileRef: React.RefObject<HTMLInputElement>;
  target: string;
  setTarget: (v: string) => void;
  paceTarget: string;
  setPaceTarget: (v: string) => void;
  busy: boolean;
  analyse: () => void;
}) {
  return (
    <Card title="GPX route analysis and race strategy">
      <div
        className={`dropzone ${p.hot ? "hot" : ""}`}
        onClick={() => p.fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          p.setHot(true);
        }}
        onDragLeave={() => p.setHot(false)}
        onDrop={(e) => {
          e.preventDefault();
          p.setHot(false);
          const f = e.dataTransfer.files?.[0];
          if (f) p.readFile(f);
        }}
      >
        {p.name ? `${p.name} (${p.pointCount} points)` : "Drop a .gpx file here, or click to choose a file"}
        <input
          ref={p.fileRef}
          type="file"
          accept=".gpx,application/gpx+xml"
          style={{ display: "none" }}
          onChange={(e) => e.target.files?.[0] && p.readFile(e.target.files[0])}
        />
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        <label className="muted" style={{ fontSize: 12 }}>
          Target time (hours:minutes)
        </label>
        <input value={p.target} onChange={(e) => p.setTarget(e.target.value)} placeholder="3:30" style={{ width: 90 }} />
        <label className="muted" style={{ fontSize: 12 }}>
          or target pace (minutes:seconds/km)
        </label>
        <input
          value={p.paceTarget}
          onChange={(e) => p.setPaceTarget(e.target.value)}
          placeholder="7:30"
          style={{ width: 90 }}
        />
        <button onClick={p.analyse} disabled={!p.gpx || p.busy}>
          {p.busy ? "Analyzing…" : "Analyze route"}
        </button>
      </div>
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
        Strategi dihitung dari grade tiap km: tanjakan dibuat lebih lambat, turunan lebih cepat, total waktu
        disesuaikan target Anda.
      </p>
    </Card>
  );
}
