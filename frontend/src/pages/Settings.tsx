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
      setMsg(`Sync complete: ${r.saved} of ${r.rows_found} activities saved (${r.start} → ${r.end}).`);
    } catch (e) {
      setMsg(`Sync failed: ${(e as Error).message}`);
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
            setMsg("COROS connected.");
            onAuthChange();
          }
        } catch (e) {
          clearInterval(iv);
          setBusy(null);
          setMsg(`COROS sign-in failed: ${(e as Error).message}`);
        }
        if (tries > 100) {
          clearInterval(iv);
          setBusy(null);
        }
      }, Math.max(2, r.interval_seconds) * 1000);
    } catch (e) {
      setMsg(`Could not start COROS sign-in: ${(e as Error).message}`);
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
      setMsg("Strava is not enabled on the server. The app owner needs to configure the Client ID and secret once.");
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
      <Card title="Sign in">
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          {stravaReady === false
            ? "This public site does not use the owner’s Strava credentials. Sign in with your own COROS account; your password is never stored."
            : "Sign in with your own COROS or Strava account. Your password is never stored."}
        </p>

        <details style={{ marginBottom: 12 }}>
          <summary style={{ cursor: "pointer", fontSize: 13 }}>How to connect (3 steps)</summary>
          <ol className="muted" style={{ fontSize: 12, margin: "8px 0 0", paddingLeft: 18 }}>
            <li>
              Klik <strong>{stravaReady === false ? "Sign in with COROS" : "Connect with Strava"}</strong>, lalu
              setujui izin baca aktivitas.
            </li>
            <li>Return here and click <strong>Sync</strong> to fetch your running data.</li>
            <li>Set your display name, then join a club from the Leaderboard.</li>
          </ol>
        </details>

        <div className="stack" style={{ gap: 12 }}>
          <div>
            <div className="row" style={{ marginBottom: 6 }}>
              <strong style={{ fontSize: 13 }}>COROS</strong>
              {auth?.providers?.coros?.connected ? (
                <Badge tone="ok">Connected</Badge>
              ) : (
                <Badge tone="off">Not connected</Badge>
              )}
            </div>
            <div className="row">
              {!auth?.providers?.coros?.connected && (
                <button onClick={connect} disabled={busy === "login"}>
                  {busy === "login" ? "Waiting for authorization…" : "Sign in with COROS"}
                </button>
              )}
              {auth?.providers?.coros?.connected && (
                <button className="ghost" onClick={() => void logout("coros")}>
                  Disconnect COROS
                </button>
              )}
              {loginUrl && (
                <a href={loginUrl} target="_blank" rel="noreferrer" className="login-url">
                  open sign-in link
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
                    Connected{auth.providers.strava.athlete ? `: ${auth.providers.strava.athlete}` : ""}
                  </Badge>
                ) : (
                  <Badge tone="off">Not connected</Badge>
                )}
              </div>
              <div className="row">
                {!auth?.providers?.strava?.connected && (
                  <button onClick={loginStrava}>Connect with Strava</button>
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
                      Copy Strava ID
                    </button>
                    <button className="ghost" onClick={() => void logout("strava")}>
                      Disconnect Strava
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </Card>

      <details className="card" style={{ padding: 0 }}>
        <summary style={{ padding: 14, cursor: "pointer", fontSize: 13 }}>Advanced settings</summary>
        <div style={{ padding: "0 14px 14px" }}>
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            Hanya perlu diubah kalau Anda memakai backend lain. Bawaannya sudah menunjuk ke
            Cloudflare Worker.
          </p>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <input
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              placeholder="https://your-api-address"
              style={{ minWidth: 260 }}
            />
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Backend token (optional)"
              type="password"
            />
            <button
              onClick={() => {
                setApiBase(apiUrl);
                setApiToken(apiKey);
                window.location.reload();
              }}
            >
              Save and reload
            </button>
          </div>
        </div>
      </details>

      <Card title="Data sync">
        <div className="row">
          <select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="180">6 months</option>
            <option value="365">1 year</option>
          </select>
          <button onClick={sync} disabled={busy !== null}>
            {busy === "sync" ? "Syncing…" : "Sync now"}
          </button>
        </div>
        {msg && <p className="muted" style={{ marginBottom: 0 }}>{msg}</p>}
      </Card>

    </div>
  );
}
