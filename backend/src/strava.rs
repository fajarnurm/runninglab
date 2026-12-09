//! Provider Strava: OAuth 2.0 + REST API v3, read-only.
//!
//! Kredensial aplikasi (client_id/client_secret) dibuat sendiri oleh pengguna di
//! https://www.strava.com/settings/api lalu ditempel lewat UI. Token disimpan
//! lokal di ~/.coros-dash/strava_token.json dan diperbarui otomatis.
use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

use crate::store::StoredActivity;

const AUTH_URL: &str = "https://www.strava.com/oauth/authorize";
const TOKEN_URL: &str = "https://www.strava.com/oauth/token";
const API: &str = "https://www.strava.com/api/v3";
pub const SCOPE: &str = "read,activity:read_all";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StravaApp {
    pub client_id: String,
    pub client_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StravaToken {
    pub access_token: String,
    pub refresh_token: String,
    /// unix timestamp kedaluwarsa
    pub expires_at: i64,
    #[serde(default)]
    pub athlete_name: Option<String>,
    #[serde(default)]
    pub athlete_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct StravaStatus {
    pub configured: bool,
    pub connected: bool,
    pub athlete: Option<String>,
    pub expires_at: Option<i64>,
    pub redirect_uri: String,
    pub scope: String,
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<T>(&raw).ok())
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

pub fn load_app(dir: &Path) -> StravaApp {
    read_json(&dir.join("strava_app.json")).unwrap_or_default()
}

pub fn save_app(dir: &Path, app: &StravaApp) -> Result<()> {
    write_json(&dir.join("strava_app.json"), app)
}

pub fn load_token(dir: &Path) -> Option<StravaToken> {
    read_json(&dir.join("strava_token.json"))
}

pub fn save_token(dir: &Path, token: &StravaToken) -> Result<()> {
    write_json(&dir.join("strava_token.json"), token)
}

pub fn clear_token(dir: &Path) -> Result<()> {
    let path = dir.join("strava_token.json");
    if path.exists() {
        std::fs::remove_file(path)?;
    }
    Ok(())
}

pub fn status(dir: &Path, redirect_uri: &str) -> StravaStatus {
    let app = load_app(dir);
    let token = load_token(dir);
    StravaStatus {
        configured: !app.client_id.trim().is_empty() && !app.client_secret.trim().is_empty(),
        connected: token.is_some(),
        athlete: token.as_ref().and_then(|t| t.athlete_name.clone()),
        expires_at: token.as_ref().map(|t| t.expires_at),
        redirect_uri: redirect_uri.to_string(),
        scope: SCOPE.to_string(),
    }
}

fn enc(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

pub fn authorize_url(app: &StravaApp, redirect_uri: &str, state: &str) -> String {
    format!(
        "{AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&approval_prompt=auto&scope={}&state={}",
        enc(&app.client_id),
        enc(redirect_uri),
        enc(SCOPE),
        enc(state)
    )
}

fn pick_token(v: &Value, previous: Option<&StravaToken>) -> StravaToken {
    let athlete = v.get("athlete");
    let name = athlete.and_then(|a| {
        let first = a.get("firstname").and_then(|x| x.as_str()).unwrap_or("");
        let last = a.get("lastname").and_then(|x| x.as_str()).unwrap_or("");
        let joined = format!("{first} {last}").trim().to_string();
        if joined.is_empty() {
            None
        } else {
            Some(joined)
        }
    });
    StravaToken {
        access_token: v
            .get("access_token")
            .and_then(|x| x.as_str())
            .unwrap_or_default()
            .to_string(),
        refresh_token: v
            .get("refresh_token")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string())
            .or_else(|| previous.map(|p| p.refresh_token.clone()))
            .unwrap_or_default(),
        expires_at: v.get("expires_at").and_then(|x| x.as_i64()).unwrap_or(0),
        athlete_name: name.or_else(|| previous.and_then(|p| p.athlete_name.clone())),
        athlete_id: athlete
            .and_then(|a| a.get("id"))
            .and_then(|x| x.as_i64())
            .or_else(|| previous.and_then(|p| p.athlete_id)),
    }
}

pub async fn exchange_code(
    http: &reqwest::Client,
    app: &StravaApp,
    code: &str,
) -> Result<StravaToken> {
    let res = http
        .post(TOKEN_URL)
        .form(&[
            ("client_id", app.client_id.as_str()),
            ("client_secret", app.client_secret.as_str()),
            ("code", code),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
        .context("gagal menghubungi Strava")?;
    let body: Value = res.json().await.context("respons token Strava tidak valid")?;
    if body.get("access_token").is_none() {
        return Err(anyhow!("Strava menolak kode otorisasi: {body}"));
    }
    Ok(pick_token(&body, None))
}

async fn refresh(http: &reqwest::Client, app: &StravaApp, token: &StravaToken) -> Result<StravaToken> {
    let res = http
        .post(TOKEN_URL)
        .form(&[
            ("client_id", app.client_id.as_str()),
            ("client_secret", app.client_secret.as_str()),
            ("refresh_token", token.refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .context("gagal refresh token Strava")?;
    let body: Value = res.json().await.context("respons refresh Strava tidak valid")?;
    if body.get("access_token").is_none() {
        return Err(anyhow!("refresh token Strava ditolak: {body}"));
    }
    Ok(pick_token(&body, Some(token)))
}

/// Token yang masih berlaku; refresh otomatis bila sudah lewat.
pub async fn valid_token(
    http: &reqwest::Client,
    dir: &Path,
) -> Result<StravaToken> {
    let app = load_app(dir);
    if app.client_id.trim().is_empty() || app.client_secret.trim().is_empty() {
        return Err(anyhow!(
            "Client ID/Secret Strava belum diisi. Buat aplikasi di strava.com/settings/api lalu tempel di menu Koneksi."
        ));
    }
    let token = load_token(dir).ok_or_else(|| anyhow!("Belum terhubung ke Strava"))?;
    let now = chrono::Utc::now().timestamp();
    if token.expires_at > now + 120 {
        return Ok(token);
    }
    let fresh = refresh(http, &app, &token).await?;
    save_token(dir, &fresh)?;
    Ok(fresh)
}

/// Ambil aktivitas sejak `after` (unix). Halaman demi halaman sampai kosong.
pub async fn fetch_activities(
    http: &reqwest::Client,
    token: &StravaToken,
    after: i64,
    max_pages: usize,
) -> Result<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();
    for page in 1..=max_pages {
        let url = format!(
            "{API}/athlete/activities?after={after}&per_page=200&page={page}"
        );
        let res = http
            .get(&url)
            .bearer_auth(&token.access_token)
            .send()
            .await
            .context("gagal memanggil Strava API")?;
        let status = res.status();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            return Err(anyhow!("Strava API {status}: {body}"));
        }
        let items = body.as_array().cloned().unwrap_or_default();
        if items.is_empty() {
            break;
        }
        let len = items.len();
        out.extend(items);
        if len < 200 {
            break;
        }
    }
    Ok(out)
}

/// Petakan sport_type Strava ke kode internal (koridor kode COROS).
pub fn sport_code(sport: &str) -> i64 {
    match sport {
        "Run" => 100,
        "VirtualRun" => 101,
        "TrailRun" => 102,
        "Ride" | "VirtualRide" => 200,
        "WeightTraining" => 402,
        "Walk" | "Hike" => 900,
        "Swim" => 300,
        _ => 500,
    }
}

pub fn map_activity(v: &Value) -> Option<StoredActivity> {
    let id = v.get("id").and_then(|x| x.as_i64())?;
    let sport = v
        .get("sport_type")
        .or_else(|| v.get("type"))
        .and_then(|x| x.as_str())
        .unwrap_or("Workout")
        .to_string();
    let date_src = v
        .get("start_date_local")
        .or_else(|| v.get("start_date"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let date = date_src.chars().take(10).collect::<String>();
    if date.len() != 10 {
        return None;
    }
    let distance_km = v
        .get("distance")
        .and_then(|x| x.as_f64())
        .unwrap_or(0.0)
        / 1000.0;
    let duration_sec = v
        .get("moving_time")
        .or_else(|| v.get("elapsed_time"))
        .and_then(|x| x.as_i64())
        .unwrap_or(0);
    let pace = if distance_km > 0.05 {
        (duration_sec as f64 / distance_km).round()
    } else {
        0.0
    };
    Some(StoredActivity {
        label_id: format!("strava-{id}"),
        sport_type: sport_code(&sport),
        date,
        sport,
        distance_km: (distance_km * 100.0).round() / 100.0,
        duration_sec,
        pace_sec_per_km: pace,
        avg_hr: v
            .get("average_heartrate")
            .and_then(|x| x.as_f64())
            .map(|x| x.round() as i64),
        calories: v
            .get("calories")
            .and_then(|x| x.as_f64())
            .map(|x| x.round() as i64),
        gain_m: v
            .get("total_elevation_gain")
            .and_then(|x| x.as_f64())
            .map(|x| x.round() as i64),
        loss_m: None,
        elev_checked: true,
        source: "strava".into(),
        synced_at: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
    })
}

pub fn callback_page(ok: bool, message: &str) -> String {
    let (title, tone) = if ok {
        ("Strava terhubung", "#0f7b3f")
    } else {
        ("Gagal menghubungkan Strava", "#b42318")
    };
    format!(
        "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\">\
         <title>{title}</title><style>body{{font-family:system-ui,sans-serif;background:#fafaf9;\
         color:#1c1917;display:grid;place-items:center;height:100vh;margin:0}}\
         main{{max-width:32rem;padding:2rem;border:1px solid #e7e5e4;border-radius:12px;background:#fff}}\
         h1{{font-size:1.1rem;margin:0 0 .5rem;color:{tone}}}p{{margin:.25rem 0;color:#57534e;font-size:.9rem}}</style>\
         </head><body><main><h1>{title}</h1><p>{message}</p>\
         <p>Tab ini boleh ditutup, lalu muat ulang dashboard.</p></main></body></html>",
        title = title,
        tone = tone,
        message = message
    )
}
