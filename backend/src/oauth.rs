//! OAuth 2.0 (PKCE) + CLI login-session flow untuk COROS MCP.
use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenSet {
    pub access_token: String,
    pub refresh_token: String,
    #[serde(default = "default_bearer")]
    pub token_type: String,
    #[serde(default)]
    pub scope: String,
    pub client_id: Option<String>,
    #[serde(default)]
    pub expires_at: i64,
}

fn default_bearer() -> String {
    "Bearer".into()
}

impl TokenSet {
    pub fn is_expired(&self, skew: i64) -> bool {
        self.expires_at > 0 && now() + skew >= self.expires_at
    }
    pub fn header_value(&self) -> String {
        format!("{} {}", self.token_type, self.access_token)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingLogin {
    pub client_id: String,
    pub verifier: String,
    pub state: String,
    pub authorize_url: String,
    pub session_id: String,
    pub poll_token: String,
    pub login_url: String,
    pub interval_seconds: u64,
}

#[derive(Debug, Deserialize)]
struct CliSession {
    #[serde(rename = "sessionId")]
    session_id: String,
    #[serde(rename = "pollToken")]
    poll_token: String,
    #[serde(rename = "loginUrl")]
    login_url: String,
    #[serde(rename = "intervalSeconds")]
    interval_seconds: Option<u64>,
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn token_path(data_dir: &std::path::Path) -> std::path::PathBuf {
    data_dir.join("token.json")
}

pub fn load_token(data_dir: &std::path::Path) -> Option<TokenSet> {
    let raw = std::fs::read_to_string(token_path(data_dir)).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_token(data_dir: &std::path::Path, token: &TokenSet) -> Result<()> {
    let path = token_path(data_dir);
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(token)?)?;
    std::fs::rename(&tmp, &path)?;
    crate::oauth::restrict_permissions(&path);
    Ok(())
}

pub fn clear_token(data_dir: &std::path::Path) {
    let _ = std::fs::remove_file(token_path(data_dir));
}

#[cfg(windows)]
pub fn restrict_permissions(_path: &std::path::Path) {
    // NTFS: file sudah di dalam folder profil user; ACL default cukup.
}

#[cfg(not(windows))]
pub fn restrict_permissions(path: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

fn pkce_verifier() -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let bytes: [u8; 32] = rand::random();
    URL_SAFE_NO_PAD.encode(bytes)
}

fn pkce_challenge(verifier: &str) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn random_state() -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let bytes: [u8; 24] = rand::random();
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Gateway mcp.coros.com mengarahkan ke cluster regional (cn/eu/us).
/// Resolve issuer konkret dari well-known discovery, fallback ke gateway.
pub async fn resolve_issuer(http: &reqwest::Client, gateway: &str) -> String {
    let gateway = gateway.trim_end_matches('/');
    let url = format!("{gateway}/.well-known/openid-configuration");
    match http.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<serde_json::Value>().await {
            Ok(v) => v
                .get("issuer")
                .and_then(|s| s.as_str())
                .map(|s| s.trim_end_matches('/').to_string())
                .unwrap_or_else(|| gateway.to_string()),
            Err(_) => gateway.to_string(),
        },
        _ => gateway.to_string(),
    }
}

pub async fn register_client(
    http: &reqwest::Client,
    issuer: &str,
    client_name: &str,
    redirect_uri: &str,
    scope: &str,
) -> Result<String> {
    let body = serde_json::json!({
        "client_name": client_name,
        "redirect_uris": [redirect_uri],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "scope": scope,
        "token_endpoint_auth_method": "none",
    });
    let resp = http
        .post(format!("{issuer}/connect/register"))
        .json(&body)
        .send()
        .await
        .context("registrasi client gagal (jaringan)")?;
    let status = resp.status();
    let payload: serde_json::Value = resp.json().await.unwrap_or_else(|_| serde_json::json!({}));
    if !status.is_success() {
        bail!("registrasi client gagal: {status} {payload}");
    }
    payload
        .get("client_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| anyhow!("respons registrasi tanpa client_id"))
}

pub async fn start_login(
    http: &reqwest::Client,
    issuer: &str,
    mcp_url: &str,
    client_name: &str,
    redirect_uri: &str,
    scope: &str,
) -> Result<PendingLogin> {
    let client_id = register_client(http, issuer, client_name, redirect_uri, scope).await?;
    let verifier = pkce_verifier();
    let challenge = pkce_challenge(&verifier);
    let state = random_state();

    let authorize_url = format!(
        "{issuer}/oauth2/authorize?response_type=code&client_id={}&redirect_uri={}&scope={}&code_challenge={}&code_challenge_method=S256&resource={}&state={}",
        urlencode(&client_id),
        urlencode(redirect_uri),
        urlencode(scope),
        urlencode(&challenge),
        urlencode(mcp_url),
        urlencode(&state),
    );

    let resp = http
        .post(format!("{issuer}/api/v1/cli/login-sessions"))
        .json(&serde_json::json!({ "clientId": client_id }))
        .send()
        .await
        .context("gagal membuat sesi login CLI")?;
    let status = resp.status();
    let session: CliSession = resp.json().await.context("respons sesi login tidak valid")?;
    if !status.is_success() {
        bail!("sesi login CLI gagal: {status}");
    }

    Ok(PendingLogin {
        client_id,
        verifier,
        state,
        authorize_url,
        session_id: session.session_id,
        poll_token: session.poll_token,
        login_url: session.login_url,
        interval_seconds: session.interval_seconds.unwrap_or(3).max(1),
    })
}

/// Cek status sesi login. `Ok(Some(token))` berarti sudah diotorisasi.
pub async fn poll_login(
    http: &reqwest::Client,
    issuer: &str,
    redirect_uri: &str,
    pending: &PendingLogin,
) -> Result<Option<TokenSet>> {
    let resp = http
        .post(format!(
            "{issuer}/api/v1/cli/login-sessions/{}/claim",
            pending.session_id
        ))
        .header("X-Poll-Token", &pending.poll_token)
        .send()
        .await
        .context("gagal polling sesi login")?;
    let payload: serde_json::Value = resp.json().await.unwrap_or_else(|_| serde_json::json!({}));
    let status = payload
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();

    match status.as_str() {
        "pending" => Ok(None),
        "authorized" => {
            let ticket = payload
                .get("loginTicket")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow!("respons authorized tanpa loginTicket"))?;
            let code = complete_authorization(http, pending, ticket, redirect_uri).await?;
            let token = exchange_code(http, issuer, redirect_uri, pending, &code).await?;
            Ok(Some(token))
        }
        "expired" => bail!("sesi login kedaluwarsa, ulangi login"),
        "failed" | "claimed" => bail!("sesi login gagal: {payload}"),
        other => bail!("status sesi login tak terduga: {other} {payload}"),
    }
}

async fn complete_authorization(
    http: &reqwest::Client,
    pending: &PendingLogin,
    login_ticket: &str,
    redirect_uri: &str,
) -> Result<String> {
    let url = format!(
        "{}&login_ticket={}",
        pending.authorize_url,
        urlencode(login_ticket)
    );
    let resp = http
        .get(&url)
        .send()
        .await
        .context("gagal memanggil authorize")?;
    let location = resp
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| anyhow!("authorize tidak mengembalikan redirect (status {})", resp.status()))?
        .to_string();
    let _ = redirect_uri;
    let (code, state) = parse_code_state(&location)?;
    if state != pending.state {
        bail!("state tidak cocok saat otorisasi");
    }
    Ok(code)
}

fn parse_code_state(url: &str) -> Result<(String, String)> {
    let query = url.split_once('?').map(|(_, q)| q).unwrap_or("");
    let mut code = None;
    let mut state = None;
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next().unwrap_or("");
        let v = it.next().unwrap_or("");
        let decoded = urldecode(v);
        match k {
            "code" => code = Some(decoded),
            "state" => state = Some(decoded),
            _ => {}
        }
    }
    Ok((
        code.ok_or_else(|| anyhow!("callback tanpa code"))?,
        state.ok_or_else(|| anyhow!("callback tanpa state"))?,
    ))
}

async fn exchange_code(
    http: &reqwest::Client,
    issuer: &str,
    redirect_uri: &str,
    pending: &PendingLogin,
    code: &str,
) -> Result<TokenSet> {
    let resp = http
        .post(format!("{issuer}/oauth2/token"))
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", pending.client_id.as_str()),
            ("code", code),
            ("redirect_uri", redirect_uri),
            ("code_verifier", pending.verifier.as_str()),
        ])
        .send()
        .await
        .context("gagal menukar code")?;
    token_from_response(resp, Some(pending.client_id.clone())).await
}

pub async fn refresh(http: &reqwest::Client, issuer: &str, token: &TokenSet) -> Result<TokenSet> {
    let client_id = token
        .client_id
        .clone()
        .ok_or_else(|| anyhow!("token tanpa client_id, ulangi login"))?;
    let resp = http
        .post(format!("{issuer}/oauth2/token"))
        .form(&[
            ("grant_type", "refresh_token"),
            ("client_id", client_id.as_str()),
            ("refresh_token", token.refresh_token.as_str()),
        ])
        .send()
        .await
        .context("gagal refresh token")?;
    token_from_response(resp, Some(client_id)).await
}

async fn token_from_response(resp: reqwest::Response, client_id: Option<String>) -> Result<TokenSet> {
    let status = resp.status();
    let payload: serde_json::Value = resp.json().await.unwrap_or_else(|_| serde_json::json!({}));
    if !status.is_success() {
        bail!("endpoint token menolak: {status} {payload}");
    }
    let access = payload
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| anyhow!("respons token tanpa access_token"))?
        .to_string();
    let refresh = payload
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| anyhow!("respons token tanpa refresh_token"))?
        .to_string();
    let expires_in = payload
        .get("expires_in")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    Ok(TokenSet {
        access_token: access,
        refresh_token: refresh,
        token_type: payload
            .get("token_type")
            .and_then(|v| v.as_str())
            .unwrap_or("Bearer")
            .to_string(),
        scope: payload
            .get("scope")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        client_id,
        expires_at: if expires_in > 0 { now() + expires_in } else { 0 },
    })
}

fn urlencode(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for b in v.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn urldecode(v: &str) -> String {
    let bytes = v.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("00");
                out.push(u8::from_str_radix(hex, 16).unwrap_or(b' '));
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            other => {
                out.push(other);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}
