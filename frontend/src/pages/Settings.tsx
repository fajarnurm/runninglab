import { useEffect, useState } from "react";
import { api, apiBase, apiToken, sessionToken, setApiBase, setApiToken, setSessionToken } from "../api";
import type { AuthStatus } from "../types";
import { Badge, Card, Loading } from "../components/ui";
import SourcePanel from "../components/SourcePanel";

export default function Settings({ auth, onAuthChange }: { auth: AuthStatus | null; onAuthChange: () => void }) {
  const [days, setDays] = useState("365");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tools, setTools] = useState<{ name: string; description: string }[] | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [apiUrl, setApiUrl] = useState(apiBase() || window.location.origin);
  const [apiKey, setApiKey] = useState(apiToken());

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

  const loginStrava = () => {
    window.location.href = api.stravaLoginUrl();
  };

  const logout = async (provider: "coros" | "strava") => {
    await api.logout(provider);
    onAuthChange();
  };

  const loadTools = async () => {
    setBusy("tools");
    try {
      const r = await api.tools();
      setTools(r.tools);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <Card title="Masuk">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Setiap pengunjung memakai akun COROS atau Strava miliknya sendiri. Password tidak pernah
          disimpan; server hanya menyimpan token akses per akun.
        </p>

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
                <button className="ghost" onClick={() => void logout("strava")}>
                  Putuskan Strava
                </button>
              )}
            </div>
          </div>
        </div>
      </Card>

      <Card title="Alamat backend">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Dashboard ini berkas statis di GitHub Pages. Datanya diambil dari backend Cloudflare Worker.
          Alamat bawaannya sudah menunjuk ke Worker; ubah hanya bila Anda memakai Worker lain.
        </p>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <input
            value={apiUrl}
            onChange={(e) => setApiUrl(e.target.value)}
            placeholder="http://127.0.0.1:8787"
            style={{ minWidth: 280 }}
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
      </Card>

      <SourcePanel onChanged={() => window.location.reload()} />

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

      <Card
        title="MCP tools COROS"
        right={
          <button className="ghost" onClick={loadTools} disabled={busy !== null}>
            {busy === "tools" ? "Memuat…" : "Muat daftar"}
          </button>
        }
      >
        {!tools && <p className="muted" style={{ margin: 0 }}>Klik “Muat daftar” untuk membaca katalog tool dari server MCP.</p>}
        {tools && (
          <table className="compact">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Deskripsi</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((t) => (
                <tr key={t.name}>
                  <td>
                    <code>{t.name}</code>
                  </td>
                  <td className="muted">{(t.description ?? "").slice(0, 140)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
