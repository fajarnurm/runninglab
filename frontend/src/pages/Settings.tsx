import { useEffect, useState } from "react";
import { api, apiBase, apiToken, setApiBase, setApiToken } from "../api";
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
    try {
      const r = await api.loginStart();
      setLoginUrl(r.login_url);
      window.open(r.login_url, "_blank", "noopener");
      const iv = setInterval(async () => {
        try {
          const p = await api.loginPoll();
          if (p.status === "connected") {
            clearInterval(iv);
            setBusy(null);
            setLoginUrl(null);
            onAuthChange();
          }
        } catch {
          clearInterval(iv);
          setBusy(null);
        }
      }, Math.max(2, r.poll_interval_seconds) * 1000);
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(null);
    }
  };

  const logout = async () => {
    await api.logout();
    onAuthChange();
  };

  const [elevMsg, setElevMsg] = useState<string | null>(null);
  const backfillElevation = async () => {
    setBusy("elev");
    setElevMsg("Mengambil elevasi sesi (1 request per aktivitas)…");
    try {
      let totalUpdated = 0;
      let remaining = 1;
      while (remaining > 0) {
        const r = await api.syncElevation(40);
        totalUpdated += r.updated;
        remaining = r.remaining;
        setElevMsg(`Elevasi: ${totalUpdated} sesi diperbarui · sisa ${remaining}`);
        if (r.updated === 0 || r.failures > 0) break;
      }
      setElevMsg(`Selesai: ${totalUpdated} sesi kini punya data elevasi.`);
    } catch (e) {
      setElevMsg(`Gagal: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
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
      <Card title="Koneksi COROS">
        <div className="row" style={{ marginBottom: 10 }}>
          {auth?.connected ? <Badge tone="ok">● Terhubung</Badge> : <Badge tone="off">○ Belum terhubung</Badge>}
          <span className="muted" style={{ fontSize: 12 }}>
            issuer: {auth?.issuer ?? "–"}
          </span>
        </div>
        <div className="row">
          {!auth?.connected && (
            <button onClick={connect} disabled={busy === "login"}>
              {busy === "login" ? "Menunggu otorisasi…" : "Hubungkan COROS"}
            </button>
          )}
          {auth?.connected && (
            <button className="ghost" onClick={logout}>
              Putuskan
            </button>
          )}
          {loginUrl && (
            <a href={loginUrl} target="_blank" rel="noreferrer" className="login-url">
              buka link login
            </a>
          )}
        </div>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
          OAuth 2.0 + PKCE resmi COROS. Password tidak disimpan; hanya token di{" "}
          <code>~/.coros-dash/token.json</code>.
        </p>
      </Card>

      <Card title="Alamat backend">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Dashboard ini hanya berkas statis. Semua data diambil dari backend Rust yang Anda jalankan sendiri.
          Di laptop, alamatnya http://127.0.0.1:8787. Kalau nanti backend dipasang di server lain, isi URL
          HTTPS-nya di sini.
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
        <div className="row" style={{ marginTop: 14, borderTop: "1px solid #26304a", paddingTop: 12 }}>
          <button className="ghost" onClick={backfillElevation} disabled={busy !== null}>
            {busy === "elev" ? "Mengambil elevasi…" : "Lengkapi elevasi sesi"}
          </button>
          <span className="muted" style={{ fontSize: 12 }}>
            ambil gain/loss tiap aktivitas dari COROS (untuk target vert trail yang akurat)
          </span>
        </div>
        {elevMsg && <p className="muted" style={{ marginBottom: 0 }}>{elevMsg}</p>}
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
