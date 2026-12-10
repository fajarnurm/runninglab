import { useEffect, useState } from "react";
import { api, fmtPace } from "../api";
import type { ClubMe, LeaderboardResp } from "../types";
import { Card, ErrorBox, Loading } from "../components/ui";

type SortKey = "distance_km" | "runs" | "longest_km" | "avg_pace_sec" | "elev_gain_m";

const PERIODS: { value: string; label: string }[] = [
  { value: "0", label: "Minggu ini" },
  { value: "-1", label: "1 minggu lalu" },
  { value: "-2", label: "2 minggu lalu" },
  { value: "-3", label: "3 minggu lalu" },
  { value: "month", label: "Total 4 minggu" },
];

export default function Leaderboard() {
  const [week, setWeek] = useState("0");
  const [data, setData] = useState<LeaderboardResp | null>(null);
  const [me, setMe] = useState<ClubMe | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "distance_km", dir: -1 });

  const load = async () => {
    setErr(null);
    try {
      const [lb, who] = await Promise.all([api.leaderboard(week), api.clubMe()]);
      setData(lb);
      setMe(who);
      if (!name && who.display_name) setName(who.display_name);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week]);

  const join = async () => {
    setBusy("join");
    setErr(null);
    try {
      await api.clubJoin(name.trim());
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const leave = async () => {
    setBusy("leave");
    try {
      await api.clubLeave();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const rows = (data?.rows ?? [])
    .slice()
    .sort((a, b) => {
      const av = (a as any)[sort.key] ?? 0;
      const bv = (b as any)[sort.key] ?? 0;
      return av === bv ? 0 : av > bv ? sort.dir : -sort.dir;
    });

  const th = (key: SortKey, label: string) => (
    <th
      style={{ cursor: "pointer", whiteSpace: "nowrap" }}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((s.dir * -1) as 1 | -1) : -1 }))}
    >
      {label}
      {sort.key === key ? (sort.dir === -1 ? " ↓" : " ↑") : ""}
    </th>
  );

  return (
    <div className="stack">
      <Card title="Weekly leaderboard">
        <div className="row" style={{ flexWrap: "wrap", marginBottom: 10 }}>
          {PERIODS.map((p) => (
            <button
              key={p.value}
              className={week === p.value ? "primary" : "ghost"}
              onClick={() => setWeek(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
        {data && (
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            {data.club.name} · {data.period.label} · {data.period.start} sampai {data.period.end} ·{" "}
            {data.active_members} anggota berlari
          </p>
        )}

        {!me?.joined && (
          <div className="row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama tampilan di papan skor"
              style={{ minWidth: 220 }}
            />
            <button className="primary" onClick={() => void join()} disabled={busy !== null || name.trim().length < 2}>
              {busy === "join" ? "Menggabung…" : "Gabung club"}
            </button>
            <span className="muted" style={{ fontSize: 12 }}>
              Data diambil dari akun yang Anda hubungkan sendiri.
            </span>
          </div>
        )}

        {me?.joined && (
          <div className="row" style={{ marginBottom: 12 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              Anda tampil sebagai <strong>{me.display_name}</strong> · {me.member_count} anggota
            </span>
            <button className="ghost" onClick={() => void leave()} disabled={busy !== null}>
              Keluar club
            </button>
          </div>
        )}

        {err && <ErrorBox msg={err} />}
        {!data && !err && <Loading label="Menghitung papan skor…" />}

        {data && rows.length === 0 && (
          <p className="muted" style={{ marginBottom: 0 }}>
            Belum ada aktivitas lari pada periode ini. Anggota perlu login lalu klik Sinkron di menu
            Koneksi.
          </p>
        )}

        {rows.length > 0 && (
          <table className="compact">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Athlete</th>
                {th("distance_km", "Distance")}
                {th("runs", "Runs")}
                {th("longest_km", "Longest")}
                {th("avg_pace_sec", "Avg Pace")}
                {th("elev_gain_m", "Elev Gain")}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.athlete}
                  style={me?.display_name === r.athlete ? { background: "rgba(47,107,87,0.12)" } : undefined}
                >
                  <td>{r.rank}</td>
                  <td>{r.athlete}</td>
                  <td>{r.distance_km.toFixed(1)} km</td>
                  <td>{r.runs}</td>
                  <td>{r.longest_km.toFixed(1)} km</td>
                  <td>{r.avg_pace_sec > 0 ? `${fmtPace(r.avg_pace_sec)}/km` : "–"}</td>
                  <td>{r.elev_gain_m > 0 ? `${r.elev_gain_m} m` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
