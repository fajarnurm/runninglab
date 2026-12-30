// OAuth COROS: dynamic client registration + PKCE + sesi login CLI yang di-poll.
// Semua langkah terjadi di server, jadi pengguna bisa login dari browser mana pun.

export type CorosToken = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  client_id: string;
  scope?: string;
};

export type PendingLogin = {
  client_id: string;
  verifier: string;
  state: string;
  authorize_url: string;
  session_id: string;
  poll_token: string;
  login_url: string;
  interval_seconds: number;
};

const b64url = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const randomB64 = (n: number): string => b64url(crypto.getRandomValues(new Uint8Array(n)));

const enc = (v: string): string => encodeURIComponent(v);

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

/** Gateway mcp.coros.com mengarah ke cluster regional; issuer diambil dari discovery. */
export async function resolveIssuer(gateway: string): Promise<string> {
  const base = gateway.replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/.well-known/openid-configuration`);
    if (!res.ok) return base;
    const body: any = await res.json();
    return typeof body?.issuer === "string" ? body.issuer.replace(/\/+$/, "") : base;
  } catch {
    return base;
  }
}

async function registerClient(
  issuer: string,
  clientName: string,
  redirectUri: string,
  scope: string,
): Promise<string> {
  const res = await fetch(`${issuer}/connect/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope,
      token_endpoint_auth_method: "none",
    }),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`registrasi client gagal: ${res.status} ${JSON.stringify(body)}`);
  if (!body?.client_id) throw new Error("respons registrasi tanpa client_id");
  return body.client_id as string;
}

export async function startLogin(opts: {
  issuer: string;
  mcpUrl: string;
  clientName: string;
  redirectUri: string;
  scope: string;
}): Promise<PendingLogin> {
  const clientId = await registerClient(opts.issuer, opts.clientName, opts.redirectUri, opts.scope);
  const verifier = randomB64(32);
  const challenge = await pkceChallenge(verifier);
  const state = randomB64(16);

  const authorizeUrl =
    `${opts.issuer}/oauth2/authorize?response_type=code` +
    `&client_id=${enc(clientId)}&redirect_uri=${enc(opts.redirectUri)}` +
    `&scope=${enc(opts.scope)}&code_challenge=${enc(challenge)}` +
    `&code_challenge_method=S256&resource=${enc(opts.mcpUrl)}&state=${enc(state)}`;

  const res = await fetch(`${opts.issuer}/api/v1/cli/login-sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId }),
  });
  const session: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`sesi login CLI gagal: ${res.status} ${JSON.stringify(session)}`);
  if (!session?.sessionId || !session?.pollToken || !session?.loginUrl) {
    throw new Error(`respons sesi login tidak lengkap: ${JSON.stringify(session)}`);
  }

  return {
    client_id: clientId,
    verifier,
    state,
    authorize_url: authorizeUrl,
    session_id: session.sessionId,
    poll_token: session.pollToken,
    login_url: session.loginUrl,
    interval_seconds: Math.max(1, Number(session.intervalSeconds ?? 3)),
  };
}

function parseCodeState(location: string): { code: string; state: string } {
  const query = location.split("?")[1] ?? "";
  const params = new URLSearchParams(query);
  const code = params.get("code");
  const state = params.get("state");
  if (!code) throw new Error("callback tanpa code");
  if (!state) throw new Error("callback tanpa state");
  return { code, state };
}

async function completeAuthorization(pending: PendingLogin): Promise<string> {
  const ticket = (pending as any).login_ticket as string;
  const res = await fetch(
    `${pending.authorize_url}&login_ticket=${enc(ticket)}`,
    { redirect: "manual" },
  );
  const location = res.headers.get("location");
  if (!location) throw new Error(`authorize tidak mengembalikan redirect (status ${res.status})`);
  const parsed = parseCodeState(location);
  if (parsed.state !== pending.state) throw new Error("Authorization state does not match");
  return parsed.code;
}

async function exchangeCode(
  issuer: string,
  redirectUri: string,
  pending: PendingLogin,
  code: string,
): Promise<CorosToken> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: pending.client_id,
    code,
    redirect_uri: redirectUri,
    code_verifier: pending.verifier,
  });
  const res = await fetch(`${issuer}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json?.access_token) {
    throw new Error(`tukar code gagal: ${res.status} ${JSON.stringify(json)}`);
  }
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? "",
    expires_at: Date.now() + Number(json.expires_in ?? 3600) * 1000,
    client_id: pending.client_id,
    scope: json.scope,
  };
}

/** Cek sesi login. null = masih menunggu. */
export async function pollLogin(
  issuer: string,
  redirectUri: string,
  pending: PendingLogin,
): Promise<CorosToken | null> {
  const res = await fetch(`${issuer}/api/v1/cli/login-sessions/${pending.session_id}/claim`, {
    method: "POST",
    headers: { "X-Poll-Token": pending.poll_token },
  });
  const payload: any = await res.json().catch(() => ({}));
  const status = String(payload?.status ?? "").toLowerCase();
  if (status === "pending") return null;
  if (status === "authorized") {
    const ticket = payload.loginTicket;
    if (!ticket) throw new Error("respons authorized tanpa loginTicket");
    const withTicket = { ...pending, login_ticket: ticket } as PendingLogin;
    const code = await completeAuthorization(withTicket);
    return exchangeCode(issuer, redirectUri, pending, code);
  }
  if (status === "expired") throw new Error("sesi login kedaluwarsa, ulangi login");
  throw new Error(`sesi login gagal: ${status} ${JSON.stringify(payload)}`);
}

export async function refreshToken(issuer: string, token: CorosToken): Promise<CorosToken> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: token.client_id,
    refresh_token: token.refresh_token,
  });
  const res = await fetch(`${issuer}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json?.access_token) {
    throw new Error(`refresh token gagal: ${res.status} ${JSON.stringify(json)}`);
  }
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? token.refresh_token,
    expires_at: Date.now() + Number(json.expires_in ?? 3600) * 1000,
    client_id: token.client_id,
    scope: json.scope ?? token.scope,
  };
}
