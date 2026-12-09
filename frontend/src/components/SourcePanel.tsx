import { useEffect, useState } from "react";
import { api, type SourceId, type SourceInfo, type StravaStatus } from "../api";
import { Badge, Card } from "./ui";

const OPTIONS: { id: SourceId; label: string; note: string }[] = [
  { id: "coros", label: "COROS", note: "Hanya aktivitas dari COROS" },
  { id: "strava", label: "Strava", note: "Hanya aktivitas dari Strava" },
  { id: "both", label: "Keduanya", note: "Gabung, sesi dobel dihitung sekali" },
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
      setMsg(`Gagal membaca sumber data: ${(e as Error).message}`);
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
      setMsg(`Gagal mengganti sumber: ${(e as Error).message}`);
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
      setMsg("Kredensial Strava tersimpan. Lanjut klik Hubungkan Strava.");
    } catch (e) {
      setMsg(`Gagal menyimpan kredensial: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy("connect");
    setMsg(null);
    try {
      const r = await api.stravaAuthUrl();
      window.open(r.url, "_blank", "noopener");
      setMsg("Selesaikan izin di tab Strava, lalu kembali ke sini dan klik Muat ulang status.");
    } catch (e) {
      setMsg(`Gagal memulai OAuth Strava: ${(e as Error).message}`);
    } finally {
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
      setMsg(`${r.fetched} aktivitas dibaca dari Strava, ${r.saved} tersimpan.`);
    } catch (e) {
      setMsg(`Gagal sinkron Strava: ${(e as Error).message}`);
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
      setMsg("Koneksi Strava diputus. Data yang sudah tersimpan tetap ada.");
    } catch (e) {
      setMsg(`Gagal memutus Strava: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const count = (id: string) => info?.sources.find((s) => s.id === id)?.count ?? 0;
  const labelCount = (id: SourceId) =>
    id === "both" ? count("coros") + count("strava") : count(id);

  return (
    <>
      <Card title="Sumber data">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Semua halaman memakai pilihan ini. Bila memilih Keduanya, sesi yang tercatat di COROS dan
          Strava pada hari dan jarak yang sama hanya dihitung sekali.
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
          Aktif: <strong>{OPTIONS.find((o) => o.id === info?.active)?.label ?? "–"}</strong>
          {info && ` · COROS ${count("coros")} · Strava ${count("strava")}`}
        </p>
      </Card>

      <Card title="Strava">
        {!strava && <p className="muted">Membaca status Strava…</p>}
        {strava && (
          <>
            <div className="row" style={{ marginBottom: 8 }}>
              {strava.connected ? (
                <Badge tone="ok">Terhubung{strava.athlete ? `: ${strava.athlete}` : ""}</Badge>
              ) : (
                <Badge tone="off">Belum terhubung</Badge>
              )}
              {strava.configured && <Badge tone="ok">Kredensial tersimpan</Badge>}
            </div>

            {!strava.configured && (
              <>
                <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                  Buat aplikasi di strava.com/settings/api, lalu isi Authorization Callback Domain
                  dengan <code>127.0.0.1</code>. Tempel Client ID dan Client Secret di bawah.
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
                    Simpan kredensial
                  </button>
                </div>
              </>
            )}

            {strava.configured && (
              <div className="row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
                {!strava.connected && (
                  <button className="primary" onClick={() => void connect()} disabled={busy !== null}>
                    Hubungkan Strava
                  </button>
                )}
                <button onClick={() => void load()} disabled={busy !== null}>
                  Muat ulang status
                </button>
                {strava.connected && (
                  <>
                    <input
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                      inputMode="numeric"
                      style={{ width: 90 }}
                      title="Berapa hari ke belakang"
                    />
                    <button className="primary" onClick={() => void syncStrava()} disabled={busy !== null}>
                      Sinkron Strava
                    </button>
                    <button onClick={() => void disconnect()} disabled={busy !== null}>
                      Putuskan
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
