import { useEffect, useState } from "react";
import { api, type SourceId, type SourceInfo, type StravaStatus } from "../api";
import { Badge, Card } from "./ui";

const OPTIONS: { id: SourceId; label: string; note: string }[] = [
  { id: "coros", label: "COROS", note: "COROS activities only" },
  { id: "strava", label: "Strava", note: "Strava activities only" },
  { id: "both", label: "Both", note: "Combine sources; duplicate activities count once" },
];

export default function SourcePanel({ onChanged }: { onChanged?: () => void }) {
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [strava, setStrava] = useState<StravaStatus | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [days, setDays] = useState("730");

  const load = async () => {
    try {
      const [s, sv] = await Promise.all([api.source(), api.stravaStatus()]);
      setInfo(s);
      setStrava(sv);
    } catch (e) {
      setMsg(`Could not load data sources: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const choose = async (id: SourceId) => {
    setBusy(id);
    setMsg(null);
    try {
      await api.setSource(id);
      await load();
      onChanged?.();
    } catch (e) {
      setMsg(`Could not change data source: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const saveApp = async () => {
    setBusy("config");
    setMsg(null);
    try {
      await api.stravaConfig(clientId, clientSecret);
      setClientSecret("");
      await load();
      setMsg("Strava credentials saved. Click Connect with Strava next.");
    } catch (e) {
      setMsg(`Could not save credentials: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy("connect");
    setMsg(null);
    try {
      window.location.href = api.stravaLoginUrl();
    } catch (e) {
      setMsg(`Could not start Strava OAuth: ${(e as Error).message}`);
      setBusy(null);
    }
  };

  const syncStrava = async () => {
    setBusy("sync");
    setMsg(null);
    try {
      const r = await api.stravaSync(Number(days));
      await load();
      onChanged?.();
      setMsg(`${r.fetched} activities read from Strava, ${r.saved} saved.`);
    } catch (e) {
      setMsg(`Strava sync failed: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy("logout");
    setMsg(null);
    try {
      await api.stravaLogout();
      await load();
      setMsg("Strava disconnected. Previously saved data is still available.");
    } catch (e) {
      setMsg(`Could not disconnect Strava: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  // Backend Worker mengelola kredensial Strava di sisi server.
  const serverManaged = true;
  const count = (id: string) => info?.sources.find((s) => s.id === id)?.count ?? 0;
  const labelCount = (id: SourceId) =>
    id === "both" ? count("coros") + count("strava") : count(id);

  return (
    <>
      <Card title="Data source">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Semua halaman memakai pilihan ini. Bila memilih Both, sesi yang tercatat di COROS dan
          Strava pada day dan jarak yang sama hanya dihitung sekali.
        </p>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {OPTIONS.map((o) => (
            <button
              key={o.id}
              onClick={() => void choose(o.id)}
              disabled={busy !== null}
              className={info?.active === o.id ? "primary" : ""}
              title={o.note}
            >
              {o.label}
              <span className="muted" style={{ marginLeft: 6, fontWeight: 400 }}>
                {labelCount(o.id)}
              </span>
            </button>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
          Active: <strong>{OPTIONS.find((o) => o.id === info?.active)?.label ?? "–"}</strong>
          {info && ` · COROS ${count("coros")} · Strava ${count("strava")}`}
        </p>
      </Card>

      <Card title="Strava">
        {!strava && <p className="muted">Loading Strava status…</p>}
        {strava && (
          <>
            <div className="row" style={{ marginBottom: 8 }}>
              {strava.connected ? (
                <Badge tone="ok">Connected{strava.athlete ? `: ${strava.athlete}` : ""}</Badge>
              ) : (
                <Badge tone="off">Not connected</Badge>
              )}
              {strava.configured && <Badge tone="ok">Credentials saved</Badge>}
            </div>

            {!strava.configured && !serverManaged && (
              <>
                <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                  Buat aplikasi di strava.com/settings/api, lalu isi Authorization Callback Domain
                  dengan <code>127.0.0.1</code>. Enter your Client ID and Client Secret below.
                </p>
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <input
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="Client ID"
                    inputMode="numeric"
                  />
                  <input
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    placeholder="Client Secret"
                    type="password"
                  />
                  <button onClick={() => void saveApp()} disabled={busy !== null || !clientId || !clientSecret}>
                    Save credentials
                  </button>
                </div>
              </>
            )}

            {(strava.configured || serverManaged) && (
              <div className="row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
                {!strava.connected && (
                  <button className="primary" onClick={() => void connect()} disabled={busy !== null}>
                    Connect Strava
                  </button>
                )}
                <button onClick={() => void load()} disabled={busy !== null}>
                  Reload status
                </button>
                {strava.connected && (
                  <>
                    <input
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                      inputMode="numeric"
                      style={{ width: 90 }}
                      title="Days to look back"
                    />
                    <button className="primary" onClick={() => void syncStrava()} disabled={busy !== null}>
                      Sync Strava
                    </button>
                    <button onClick={() => void disconnect()} disabled={busy !== null}>
                      Disconnect
                    </button>
                  </>
                )}
              </div>
            )}

            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
              Callback: <code>{strava.redirect_uri}</code> · Scope: <code>{strava.scope}</code>
            </p>
          </>
        )}
        {msg && <p style={{ fontSize: 12, marginBottom: 0 }}>{msg}</p>}
      </Card>
    </>
  );
}
