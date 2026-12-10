import { useEffect, useState } from "react";
import { api, apiBase, apiToken, sessionToken, setApiBase, setApiToken, setSessionToken } from "../api";
import type { AuthStatus } from "../types";
import { Badge, Card, Loading } from "../components/ui";

export default function Settings({ auth, onAuthChange }: { auth: AuthStatus | null; onAuthChange: () => void }) {
  const [days, setDays] = useState("365");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [apiUrl, setApiUrl] = useState(apiBase() || window.location.origin);
  const [apiKey, setApiKey] = useState(apiToken());
  const [stravaReady, setStravaReady] = useState<boolean | null>(null);

  const sync = async () => {
    setBusy("sync");
    setMsg(null);
    try {
      const r = await api.sync(Number(days));
      setMsg(`Sync selesai: ${r.saved} dari ${r.rows_found} aktivitas tersimpan (${r.start} → ${r.end}).`);
    } catch (e) {
      setMsg(`Gagal sync: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy("login");
    setMsg(null);
    try {
      const r = await api.loginStart();
      setSessionToken(r.session_token);
      setLoginUrl(r.login_url);
      window.open(r.login_url, "_blank", "noopener");
      let tries = 0;
      const iv = setInterval(async () => {
        tries += 1;
        try {
          const p = await api.loginPoll(r.state);
          if (p.status === "connected") {
            clearInterval(iv);
            setBusy(null);
            setLoginUrl(null);
            setMsg("COROS terhubung.");
            onAuthChange();
          }
        } catch (e) {
          clearInterval(iv);
          setBusy(null);
          setMsg(`Login COROS gagal: ${(e as Error).message}`);
        }
        if (tries > 100) {
          clearInterval(iv);
          setBusy(null);
        }
      }, Math.max(2, r.interval_seconds) * 1000);
    } catch (e) {
      setMsg(`Gagal memulai login COROS: ${(e as Error).message}`);
      setBusy(null);
    }
  };

  useEffect(() => {
    api
      .config()
      .then((c) => setStravaReady(Boolean(c.strava_configured)))
      .catch(() => setStravaReady(null));
  }, []);

  const loginStrava = () => {
    if (stravaReady === false) {
      setMsg("Strava belum diaktifkan di server. Pemilik aplikasi perlu memasang Client ID & Secret sekali saja.");
      return;
    }
    window.location.href = api.stravaLoginUrl();
  };

  const logout = async (provider: "coros" | "strava") => {
    await api.logout(provider);
    onAuthChange();
  };

  return (
    <div className="stack">
      <Card title="Masuk">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          {stravaReady === false
            ? "Situs publik ini tidak memakai kredensial Strava pemilik. Masuk memakai akun COROS masing-masing; password tidak pernah disimpan."
            : "Masuk dengan akun COROS atau Strava masing-masing. Password tidak pernah disimpan."}
        </p>

        <details style={{ marginBottom: 12 }}>
          <summary style={{ cursor: "pointer", fontSize: 13 }}>Cara masuk (3 langkah)</summary>
          <ol className="muted" style={{ fontSize: 12, margin: "8px 0 0", paddingLeft: 18 }}>
            <li>
              Klik <strong>{stravaReady === false ? "Masuk dengan COROS" : "Masuk dengan Strava"}</strong>, lalu
              setujui izin baca aktivitas.
            </li>
            <li>Kembali ke halaman ini, klik <strong>Sinkron</strong> untuk menarik data lari.</li>
            <li>Isi nama tampilan, lalu gabung club dari menu Leaderboard.</li>
          </ol>
        </details>

        <div className="stack" style={{ gap: 12 }}>
          <div>
            <div className="row" style={{ marginBottom: 6 }}>
              <strong style={{ fontSize: 13 }}>COROS</strong>
              {auth?.providers?.coros?.connected ? (
                <Badge tone="ok">Terhubung</Badge>
              ) : (
                <Badge tone="off">Belum terhubung</Badge>
              )}
            </div>
            <div className="row">
              {!auth?.providers?.coros?.connected && (
                <button onClick={connect} disabled={busy === "login"}>
                  {busy === "login" ? "Menunggu otorisasi…" : "Masuk dengan COROS"}
                </button>
              )}
              {auth?.providers?.coros?.connected && (
                <button className="ghost" onClick={() => void logout("coros")}>
                  Putuskan COROS
                </button>
              )}
              {loginUrl && (
                <a href={loginUrl} target="_blank" rel="noreferrer" className="login-url">
                  buka link login
                </a>
              )}
            </div>
          </div>

          {stravaReady === true && (
            <div>
              <div className="row" style={{ marginBottom: 6 }}>
                <strong style={{ fontSize: 13 }}>Strava</strong>
                {auth?.providers?.strava?.connected ? (
                  <Badge tone="ok">
                    Terhubung{auth.providers.strava.athlete ? `: ${auth.providers.strava.athlete}` : ""}
                  </Badge>
                ) : (
                  <Badge tone="off">Belum terhubung</Badge>
                )}
              </div>
              <div className="row">
                {!auth?.providers?.strava?.connected && (
                  <button onClick={loginStrava}>Masuk dengan Strava</button>
                )}
                {auth?.providers?.strava?.connected && (
                  <>
                    <button
                      className="ghost"
                      onClick={() => {
                        const id = auth?.providers?.strava?.athlete_id;
                        if (id) void navigator.clipboard.writeText(String(id));
                      }}
                    >
                      Salin ID Strava
                    </button>
                    <button className="ghost" onClick={() => void logout("strava")}>
                      Putuskan Strava
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </Card>

      <details className="card" style={{ padding: 0 }}>
        <summary style={{ padding: 14, cursor: "pointer", fontSize: 13 }}>Pengaturan lanjutan</summary>
        <div style={{ padding: "0 14px 14px" }}>
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            Hanya perlu diubah kalau Anda memakai backend lain. Bawaannya sudah menunjuk ke
            Cloudflare Worker.
          </p>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <input
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              placeholder="https://api.fajarnurm.dev"
              style={{ minWidth: 260 }}
            />
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Token backend (opsional)"
              type="password"
            />
            <button
              onClick={() => {
                setApiBase(apiUrl);
                setApiToken(apiKey);
                window.location.reload();
              }}
            >
              Simpan dan muat ulang
            </button>
          </div>
        </div>
      </details>

      <Card title="Sinkronisasi data">
        <div className="row">
          <select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="30">30 hari</option>
            <option value="90">90 hari</option>
            <option value="180">6 bulan</option>
            <option value="365">1 tahun</option>
          </select>
          <button onClick={sync} disabled={busy !== null}>
            {busy === "sync" ? "Menyinkronkan…" : "Sync sekarang"}
          </button>
        </div>
        {msg && <p className="muted" style={{ marginBottom: 0 }}>{msg}</p>}
      </Card>

    </div>
  );
}
