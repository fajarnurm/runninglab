import { useEffect, useState } from "react";
import { api, fmtPace } from "../api";
import type { Recommendation } from "../types";
import { Badge, Card, Empty, ErrorBox, Loading, Stat } from "../components/ui";

const GOALS = [
  { id: "vo2max", title: "Improve VO2 max", desc: "3–5 minute intervals plus threshold work. Suitable for 5K–10K." },
  { id: "trail", title: "Trail run / race prep", desc: "Hill repeats, long elevated trail runs, and downhill technique." },
  { id: "threshold", title: "Lactate threshold", desc: "Tempo and 1 km intervals to improve sustainable pace." },
  { id: "aerobic", title: "Aerobic base", desc: "Easy runs and long runs; a foundation for every distance." },
];

const DAY_IDX: Record<string, number> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0 };

/** Tanggal terdekat (day ini atau setelahnya) untuk nama day tertentu. */
function nextDateFor(dayName: string): string {
  const target = DAY_IDX[dayName] ?? 1;
  const d = new Date();
  const diff = (target - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

export default function Training() {
  const [goal, setGoal] = useState("vo2max");
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dates, setDates] = useState<Record<number, string>>({});
  const [sent, setSent] = useState<Record<number, string>>({});
  const [sending, setSending] = useState<number | null>(null);
  const [schedule, setSchedule] = useState<string | null>(null);
  const [schedBusy, setSchedBusy] = useState(false);

  const send = async (i: number, workout: any) => {
    if (!workout || !rec) return;
    const iso = dates[i] ?? nextDateFor(rec.sessions[i].day);
    const ymd = iso.replace(/-/g, "");
    setSending(i);
    try {
      await api.scheduleCreate(ymd, workout);
      setSent((prev) => ({ ...prev, [i]: `✓ sent to COROS (${ymd})` }));
    } catch (e) {
      setSent((prev) => ({ ...prev, [i]: `✗ ${(e as Error).message}` }));
    } finally {
      setSending(null);
    }
  };

  const loadSchedule = async () => {
    setSchedBusy(true);
    try {
      const r = await api.scheduleList();
      setSchedule(r.schedule);
    } catch (e) {
      setSchedule(`Error: ${(e as Error).message}`);
    } finally {
      setSchedBusy(false);
    }
  };

  const load = () => {
    setErr(null);
    setRec(null);
    api
      .recommendations(goal)
      .then(setRec)
      .catch((e) => setErr((e as Error).message));
  };
  useEffect(load, [goal]);

  return (
    <div className="stack">
      <div className="grid-3">
        {GOALS.map((g) => (
          <div key={g.id} className={`goal-card ${goal === g.id ? "active" : ""}`} onClick={() => setGoal(g.id)}>
            <h4>{g.title}</h4>
            <p>{g.desc}</p>
          </div>
        ))}
      </div>

      {err && <ErrorBox msg={err} onRetry={load} />}
      {!rec && !err && <Loading label="Building recommendations from your running data…" />}

      {rec && (
        <>
          <div className="grid grid-3">
            <Stat label="Program focus" value={rec.focus} hint={`Goal: ${rec.goal}`} tone="good" />
            <Stat label="VO2max" value={rec.metrics.vo2max?.toFixed(0) ?? "–"} unit="ml/kg/min" hint={`threshold ${fmtPace(rec.metrics.threshold_pace_sec)}/km`} />
            <Stat label="Easy pace (Z2)" value={fmtPace(rec.metrics.easy_pace_sec)} unit="/km" hint={`5K pace ≈ ${fmtPace(rec.metrics.predicted_5k_pace_sec)}/km`} />
            <Stat
              label="Weekly volume"
              value={rec.metrics.weekly_km_avg?.toFixed(1)}
              unit="km"
              hint={`7-day change: ${rec.metrics.ramp_pct > 0 ? "+" : ""}${rec.metrics.ramp_pct?.toFixed(0)}%`}
              tone={rec.metrics.ramp_pct > 25 ? "bad" : rec.metrics.ramp_pct > 10 ? "warn" : "good"}
            />
            <Stat
              label="Recovery"
              value={rec.metrics.recovery_pct?.toFixed(0)}
              unit="%"
              tone={rec.metrics.recovery_pct >= 80 ? "good" : rec.metrics.recovery_pct >= 50 ? "warn" : "bad"}
              hint="from COROS, current"
            />
          </div>

          <Card title="Your data analysis">
            <ul className="list">
              {rec.assessment.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </Card>

          <Card title={`Weekly training plan: ${rec.focus}`} right={<Badge tone="ok">{rec.sessions.length} sesi</Badge>}>
            {rec.sessions.length === 0 ? (
              <Empty>No sessions yet.</Empty>
            ) : (
              rec.sessions.map((s, i) => (
                <div className="session" key={i}>
                  <div className="top">
                    <span className="day">{s.day}</span>
                    <span className="title">{s.title}</span>
                    <span className="type">{s.type}</span>
                  </div>
                  <p className="muted">{s.purpose}</p>
                  <p>{s.structure}</p>
                  <p className="target">Target: {s.target}</p>
                  {s.workout && (
                    <div className="row" style={{ marginTop: 8 }}>
                      <input
                        type="date"
                        value={dates[i] ?? nextDateFor(s.day)}
                        min={new Date().toISOString().slice(0, 10)}
                        max={new Date(Date.now() + 89 * 86400000).toISOString().slice(0, 10)}
                        onChange={(e) => setDates((prev) => ({ ...prev, [i]: e.target.value }))}
                      />
                      <button onClick={() => send(i, s.workout)} disabled={sending !== null}>
                        {sending === i ? "Sending…" : "Send to COROS"}
                      </button>
                      {sent[i] && <span className="muted" style={{ fontSize: 12 }}>{sent[i]}</span>}
                    </div>
                  )}
                </div>
              ))
            )}
          </Card>

          <Card
            title="COROS schedule for the next 7 days"
            right={
              <button className="ghost" onClick={loadSchedule} disabled={schedBusy}>
                {schedBusy ? "Loading…" : "Load schedule"}
              </button>
            }
          >
            {schedule ? <pre>{schedule}</pre> : <Empty>Click “Load schedule” to read your COROS calendar.</Empty>}
          </Card>

          <Card title="Progression rules">
            <ul className="list">
              {rec.rules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
