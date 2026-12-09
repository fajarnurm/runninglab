//! Handler HTTP untuk dashboard.
use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

use crate::{mcp::McpClient, oauth, store, AppState};

type St = State<Arc<AppState>>;

pub struct ApiError(anyhow::Error);

impl<E: Into<anyhow::Error>> From<E> for ApiError {
    fn from(e: E) -> Self {
        ApiError(e.into())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        tracing::warn!("api error: {:#}", self.0);
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("{:#}", self.0) })),
        )
            .into_response()
    }
}

type ApiResult = Result<Json<Value>, ApiError>;

// ---------- pilihan sumber data (COROS / Strava) ----------

fn settings_path(dir: &std::path::Path) -> std::path::PathBuf {
    dir.join("settings.json")
}

/// "coros" (default), "strava", atau "both".
pub fn active_source(dir: &std::path::Path) -> String {
    let raw = std::fs::read_to_string(settings_path(dir)).unwrap_or_default();
    let value: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
    match value.get("source").and_then(|s| s.as_str()) {
        Some("strava") => "strava".into(),
        Some("both") => "both".into(),
        _ => "coros".into(),
    }
}

fn save_source(dir: &std::path::Path, source: &str) -> anyhow::Result<()> {
    let body = serde_json::json!({ "source": source });
    std::fs::write(settings_path(dir), serde_json::to_vec_pretty(&body)?)?;
    Ok(())
}

fn view_rows(st: &AppState) -> Vec<store::StoredActivity> {
    let active = active_source(&st.data_dir);
    let view = st.store.lock().unwrap().view(&active);
    view
}

/// Ambil token valid (refresh otomatis bila kedaluwarsa).
async fn ensure_token(st: &AppState) -> anyhow::Result<oauth::TokenSet> {
    let mut token = oauth::load_token(&st.data_dir)
        .ok_or_else(|| anyhow::anyhow!("belum terhubung ke COROS, login dulu"))?;
    if token.is_expired(120) {
        let refreshed = oauth::refresh(&st.http, &st.issuer, &token).await?;
        oauth::save_token(&st.data_dir, &refreshed)?;
        token = refreshed;
    }
    Ok(token)
}

async fn client(st: &AppState) -> anyhow::Result<McpClient> {
    let token = ensure_token(st).await?;
    Ok(McpClient::new(
        st.http.clone(),
        st.mcp_url.clone(),
        token.header_value(),
    ))
}

pub async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "service": "coros-dash", "version": env!("CARGO_PKG_VERSION") }))
}

pub async fn auth_status(State(st): St) -> Json<Value> {
    match oauth::load_token(&st.data_dir) {
        Some(t) => Json(json!({
            "connected": true,
            "scope": t.scope,
            "expires_at": t.expires_at,
            "expired": t.is_expired(0),
            "issuer": st.issuer,
        })),
        None => Json(json!({ "connected": false, "issuer": st.issuer })),
    }
}

pub async fn login_start(State(st): St) -> ApiResult {
    let pending = oauth::start_login(
        &st.http,
        &st.issuer,
        &st.mcp_url,
        &st.client_name,
        &st.redirect_uri,
        &st.scopes,
    )
    .await?;
    let out = json!({
        "login_url": pending.login_url,
        "expires_hint_seconds": 300,
        "poll_interval_seconds": pending.interval_seconds,
    });
    *st.pending.lock().unwrap() = Some(pending);
    Ok(Json(out))
}

pub async fn login_poll(State(st): St) -> ApiResult {
    let pending = {
        let guard = st.pending.lock().unwrap();
        guard.clone().ok_or_else(|| anyhow::anyhow!("tidak ada sesi login aktif"))?
    };
    match oauth::poll_login(&st.http, &st.issuer, &st.redirect_uri, &pending).await? {
        None => Ok(Json(json!({ "status": "pending" }))),
        Some(token) => {
            oauth::save_token(&st.data_dir, &token)?;
            *st.pending.lock().unwrap() = None;
            Ok(Json(json!({ "status": "connected", "scope": token.scope })))
        }
    }
}

pub async fn logout(State(st): St) -> Json<Value> {
    oauth::clear_token(&st.data_dir);
    *st.pending.lock().unwrap() = None;
    Json(json!({ "connected": false }))
}

pub async fn tools(State(st): St) -> ApiResult {
    let c = client(&st).await?;
    let tools = c.list_tools().await?;
    let names: Vec<Value> = tools
        .iter()
        .map(|t| {
            json!({
                "name": t.get("name").cloned().unwrap_or(Value::Null),
                "description": t.get("description").cloned().unwrap_or(Value::Null),
            })
        })
        .collect();
    Ok(Json(json!({ "count": names.len(), "tools": names })))
}

#[derive(Deserialize)]
pub struct ActivitiesQuery {
    pub start: Option<String>,
    pub end: Option<String>,
    pub limit: Option<i64>,
    pub sport: Option<i64>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct RunRow {
    pub label_id: Option<String>,
    pub sport_type: i64,
    pub sport: String,
    pub date: String,
    pub distance_km: f64,
    pub duration_sec: i64,
    pub pace_sec_per_km: f64,
    pub avg_hr: Option<i64>,
    pub calories: Option<i64>,
    #[serde(default)]
    pub gain_m: Option<i64>,
    #[serde(default)]
    pub loss_m: Option<i64>,
}

pub async fn activities(State(st): St, Query(q): Query<ActivitiesQuery>) -> ApiResult {
    let c = client(&st).await?;
    let mut args = json!({
        "limit": q.limit.unwrap_or(30),
    });
    if let Some(s) = &q.start {
        args["startDate"] = json!(s);
    }
    if let Some(e) = &q.end {
        args["endDate"] = json!(e);
    }
    if let Some(sp) = q.sport {
        args["sportTypeCodes"] = json!([sp]);
    }
    let (text, _raw) = c.call_tool("querySportRecords", args).await?;
    let rows = parse_records(&text);
    Ok(Json(json!({ "raw": text, "rows": rows })))
}

pub async fn activity_detail(State(st): St, Query(q): Query<DetailQuery>) -> ApiResult {
    let label_id = q
        .label_id
        .ok_or_else(|| anyhow::anyhow!("label_id wajib diisi"))?;
    let sport_type = q.sport_type.ok_or_else(|| anyhow::anyhow!("sport_type wajib"))?;
    let c = client(&st).await?;
    let (detail, _) = c
        .call_tool(
            "getActivityDetail",
            json!({ "labelId": label_id, "sportType": sport_type }),
        )
        .await?;
    let laps = c
        .call_tool(
            "queryActivityLapData",
            json!({ "labelId": label_id, "sportType": sport_type }),
        )
        .await
        .map(|(t, _)| t)
        .unwrap_or_default();
    Ok(Json(json!({
        "detail": unescape_text(&detail),
        "laps": extract_laps(&unescape_text(&laps))
    })))
}

#[derive(Deserialize)]
pub struct DetailQuery {
    pub label_id: Option<String>,
    pub sport_type: Option<i64>,
}

#[derive(Deserialize)]
pub struct DailyQuery {
    pub start: Option<String>,
    pub end: Option<String>,
}

pub async fn daily(State(st): St, Query(q): Query<DailyQuery>) -> ApiResult {
    let c = client(&st).await?;
    let mut args = json!({});
    if let Some(s) = &q.start {
        args["startDate"] = json!(s);
    }
    if let Some(e) = &q.end {
        args["endDate"] = json!(e);
    }
    let (text, _) = c.call_tool("queryDailyHealthData", args).await?;
    Ok(Json(json!({ "raw": text })))
}

#[derive(Deserialize)]
pub struct SyncReq {
    pub days: Option<i64>,
}

pub async fn sync(State(st): St, Json(req): Json<SyncReq>) -> ApiResult {
    let days = req.days.unwrap_or(30).clamp(1, 730);
    let end = chrono::Local::now().format("%Y%m%d").to_string();
    let start = (chrono::Local::now() - chrono::Duration::days(days))
        .format("%Y%m%d")
        .to_string();

    let c = client(&st).await?;
    let rows = fetch_paginated(&c, &start, &end).await?;

    let mut to_store: Vec<store::StoredActivity> = Vec::new();
    for r in &rows {
        let Some(label_id) = r.label_id.clone() else { continue };
        to_store.push(store::StoredActivity {
            label_id,
            sport_type: r.sport_type,
            date: r.date.clone(),
            sport: if r.sport.is_empty() {
                sport_name(r.sport_type)
            } else {
                r.sport.clone()
            },
            distance_km: r.distance_km,
            duration_sec: r.duration_sec,
            pace_sec_per_km: r.pace_sec_per_km,
            avg_hr: r.avg_hr,
            calories: r.calories,
            gain_m: r.gain_m,
            loss_m: r.loss_m,
            elev_checked: false,
            source: "coros".into(),
            synced_at: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        });
    }
    let found = rows.len();
    let saved = st.store.lock().unwrap().upsert(to_store)?;
    Ok(Json(json!({
        "requested_days": days,
        "start": start,
        "end": end,
        "rows_found": found,
        "saved": saved,
        "rows_without_id": found.saturating_sub(saved),
    })))
}

/// COROS membatasi jumlah record per panggilan (limit). Untuk riwayat panjang,
/// rentang dipecah per 90 hari; kalau satu jendela masih mentok limit, jendela
/// dibelah dua sampai selebar 1 hari.
async fn fetch_paginated(
    c: &McpClient,
    start: &str,
    end: &str,
) -> anyhow::Result<Vec<RunRow>> {
    const LIMIT: i64 = 500;
    let mut windows: Vec<(String, String)> = Vec::new();
    let mut cursor = chrono::NaiveDate::parse_from_str(start, "%Y%m%d")?;
    let end_date = chrono::NaiveDate::parse_from_str(end, "%Y%m%d")?;
    while cursor <= end_date {
        let w_end = (cursor + chrono::Duration::days(89)).min(end_date);
        windows.push((
            cursor.format("%Y%m%d").to_string(),
            w_end.format("%Y%m%d").to_string(),
        ));
        cursor = w_end + chrono::Duration::days(1);
    }

    let mut seen: std::collections::HashMap<String, RunRow> = Default::default();
    let mut calls = 0usize;
    while let Some((ws, we)) = windows.pop() {
        calls += 1;
        let (text, _) = c
            .call_tool(
                "querySportRecords",
                json!({ "startDate": ws, "endDate": we, "limit": LIMIT }),
            )
            .await?;
        let batch = parse_records(&text);
        let saturated = batch.len() as i64 >= LIMIT;
        let ws_d = chrono::NaiveDate::parse_from_str(&ws, "%Y%m%d")?;
        let we_d = chrono::NaiveDate::parse_from_str(&we, "%Y%m%d")?;
        if saturated && ws_d < we_d {
            let mid = ws_d + chrono::Duration::days(((we_d - ws_d).num_days() / 2).max(1));
            windows.push((ws.clone(), mid.format("%Y%m%d").to_string()));
            windows.push((
                (mid + chrono::Duration::days(1)).format("%Y%m%d").to_string(),
                we.clone(),
            ));
            continue;
        }
        for r in batch {
            match r.label_id.clone() {
                Some(id) => {
                    seen.insert(id, r);
                }
                None => {
                    seen.insert(format!("{}|{}|{}", r.date, r.sport, r.distance_km), r);
                }
            }
        }
    }
    tracing::info!("sync: {} panggilan MCP, {} aktivitas unik", calls, seen.len());
    let mut out: Vec<RunRow> = seen.into_values().collect();
    out.sort_by(|a, b| b.date.cmp(&a.date));
    Ok(out)
}

#[derive(Deserialize)]
pub struct ElevationReq {
    pub limit: Option<i64>,
}

/// Lengkapi elevasi tiap sesi lewat getActivityDetail (1 call per aktivitas).
pub async fn sync_elevation(State(st): St, Json(req): Json<ElevationReq>) -> ApiResult {
    let cap = req.limit.unwrap_or(40).clamp(1, 200);
    let pending: Vec<store::StoredActivity> = st
        .store
        .lock()
        .unwrap()
        .all()
        .into_iter()
        .filter(|a| !a.elev_checked)
        .collect();
    let total_pending = pending.len();
    if total_pending == 0 {
        return Ok(Json(json!({ "updated": 0, "remaining": 0, "total_pending": 0 })));
    }

    let c = client(&st).await?;
    let mut updated = 0usize;
    let mut failures = 0usize;
    for a in pending.iter().take(cap as usize) {
        match c
            .call_tool(
                "getActivityDetail",
                json!({ "labelId": a.label_id, "sportType": a.sport_type }),
            )
            .await
        {
            Ok((text, _)) => {
                let (gain, loss) = parsers::detail_extra(&text);
                let mut row = a.clone();
                row.gain_m = gain;
                row.loss_m = loss;
                row.elev_checked = true;
                if st.store.lock().unwrap().upsert(vec![row]).is_ok() && gain.is_some() {
                    updated += 1;
                }
            }
            Err(e) => {
                failures += 1;
                tracing::warn!("elevasi gagal untuk {}: {e}", a.label_id);
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    }
    Ok(Json(json!({
        "updated": updated,
        "failures": failures,
        "remaining": total_pending.saturating_sub(updated + failures),
        "total_pending": total_pending,
    })))
}

#[derive(Deserialize)]
pub struct ScheduleReq {
    pub date: String,
    pub course: Value,
}

/// Buat workout langsung di kalender COROS (createScheduledWorkout).
pub async fn schedule_create(State(st): St, Json(req): Json<ScheduleReq>) -> ApiResult {
    let c = client(&st).await?;
    let (text, raw) = c
        .call_tool(
            "createScheduledWorkout",
            json!({ "date": req.date, "course": req.course }),
        )
        .await?;
    Ok(Json(json!({ "ok": true, "result": text, "raw": raw })))
}

#[derive(Deserialize)]
pub struct ScheduleQuery {
    pub start: Option<String>,
    pub end: Option<String>,
}

/// Lihat jadwal latihan COROS pada rentang tanggal (queryTrainingSchedule).
pub async fn schedule_list(State(st): St, Query(q): Query<ScheduleQuery>) -> ApiResult {
    let c = client(&st).await?;
    let start = q
        .start
        .unwrap_or_else(|| chrono::Local::now().format("%Y%m%d").to_string());
    let end = q
        .end
        .unwrap_or_else(|| (chrono::Local::now() + chrono::Duration::days(7)).format("%Y%m%d").to_string());
    let (text, _) = c
        .call_tool("queryTrainingSchedule", json!({ "startDate": start, "endDate": end }))
        .await?;
    Ok(Json(json!({ "start": start, "end": end, "schedule": parsers::unescape(&text) })))
}

#[derive(Deserialize)]
pub struct SummaryQuery {
    pub days: Option<i64>,
}

pub async fn summary(State(st): St, Query(q): Query<SummaryQuery>) -> ApiResult {
    let days = q.days.unwrap_or(28).clamp(1, 730);
    let rows = view_rows(&st);
    let s = store::Store::summary_of(&rows, days);
    Ok(Json(json!({ "days": days, "summary": s, "source": active_source(&st.data_dir) })))
}

#[derive(Deserialize)]
pub struct StoredQuery {
    pub limit: Option<i64>,
}

pub async fn stored(State(st): St, Query(q): Query<StoredQuery>) -> ApiResult {
    let active = active_source(&st.data_dir);
    let limit = q.limit.unwrap_or(50).clamp(1, 500) as usize;
    let (counts, total_cached, total_view, rows) = {
        let conn = st.store.lock().unwrap();
        let counts = conn.counts();
        let total_cached = conn.len();
        let view = conn.view(&active);
        let total_view = view.len();
        (counts, total_cached, total_view, view.into_iter().take(limit).collect::<Vec<_>>())
    };
    Ok(Json(json!({
        "rows": rows,
        "total_cached": total_cached,
        "total_view": total_view,
        "source": active,
        "counts": { "coros": counts.0, "strava": counts.1 },
    })))
}

// ---------- parsing output teks MCP ----------

fn duration_to_sec(v: &str) -> i64 {
    let parts: Vec<i64> = v
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<i64>().ok())
        .collect();
    match parts.len() {
        3 => parts[0] * 3600 + parts[1] * 60 + parts[2],
        2 => parts[0] * 60 + parts[1],
        1 => parts[0],
        _ => 0,
    }
}

fn pace_to_sec(v: &str) -> f64 {
    let clean: String = v
        .trim()
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == ':')
        .collect();
    let parts: Vec<f64> = clean
        .split(':')
        .filter_map(|p| p.parse::<f64>().ok())
        .collect();
    match parts.len() {
        2 => parts[0] * 60.0 + parts[1],
        3 => parts[0] * 3600.0 + parts[1] * 60.0 + parts[2],
        _ => 0.0,
    }
}

pub fn sport_name(code: i64) -> String {
    match code {
        8 => "Lari",
        15 => "Trail Run",
        20 => "Track Run",
        9 => "Sepeda",
        10 => "Renang",
        31 => "Jalan",
        23 => "Strength",
        9807 => "Lari (COROS)",
        _ => "Lainnya",
    }
    .to_string()
}

fn take_number(s: &str) -> f64 {
    let digits: String = s
        .chars()
        .skip_while(|c| !c.is_ascii_digit() && *c != '-')
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .collect();
    digits.replace(',', ".").parse().unwrap_or(0.0)
}

/// Teks dari tool bisa terbungkus kutip JSON ("...\n..."). Buka dulu.
fn unescape_text(text: &str) -> String {
    let t = text.trim();
    if t.starts_with('"') && t.ends_with('"') && t.len() > 1 {
        if let Ok(s) = serde_json::from_str::<String>(t) {
            return s;
        }
    }
    text.to_string()
}

/// Header record COROS: `1. Outdoor Run — 2026-12-08`
fn parse_header(line: &str) -> Option<RunRow> {
    let (num, rest) = line.split_once(". ")?;
    if num.is_empty() || !num.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let (name, date) = rest
        .rsplit_once('\u{2014}')
        .or_else(|| rest.rsplit_once(" - "))?;
    let date = date.trim();
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    Some(RunRow {
        label_id: None,
        sport_type: 0,
        sport: name.trim().to_string(),
        date: date.to_string(),
        distance_km: 0.0,
        duration_sec: 0,
        pace_sec_per_km: 0.0,
        avg_hr: None,
        calories: None,
        gain_m: None,
        loss_m: None,
    })
}

/// Parse output `querySportRecords` menjadi baris terstruktur.
pub fn parse_records(text: &str) -> Vec<RunRow> {
    let cleaned = unescape_text(text);
    let mut rows: Vec<RunRow> = Vec::new();

    for line in cleaned.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(row) = parse_header(trimmed) {
            rows.push(row);
            continue;
        }
        let Some(row) = rows.last_mut() else { continue };
        for segment in trimmed.split('|') {
            let segment = segment.trim();
            let Some((key, value)) = segment.split_once(':') else {
                continue;
            };
            let key = key.trim().to_ascii_lowercase();
            let value = value.trim();
            match key.as_str() {
                "duration" | "workout time" | "moving time" => {
                    row.duration_sec = duration_to_sec(value)
                }
                "distance" => row.distance_km = take_number(value),
                "average pace" | "avg pace" => row.pace_sec_per_km = pace_to_sec(value),
                "avg hr" | "average heart rate" => row.avg_hr = Some(take_number(value) as i64),
                "calories" => row.calories = Some(take_number(value) as i64),
                "labelid" | "label id" => {
                    if !value.is_empty() {
                        row.label_id = Some(value.to_string())
                    }
                }
                "sporttype" | "sport type" => row.sport_type = value.parse().unwrap_or(0),
                _ => {}
            }
        }
    }
    rows
}

/// Ambil array lap dari JSON lap (bila tool mengembalikan JSON).
fn extract_laps(text: &str) -> Value {
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        return v;
    }
    json!({ "text": text })
}

// ============ filter lari, tren, wellness, rekomendasi, rute ============

use crate::{parsers, plan, route};

pub fn is_run_family(code: i64) -> bool {
    matches!(code, 100 | 101 | 102)
}

fn kind_match(kind: &str, code: i64) -> bool {
    match kind {
        "road" => code == 100,
        "trail" => code == 102,
        "indoor" => code == 101,
        "run" => is_run_family(code),
        _ => true,
    }
}

fn days_ago(days: i64) -> String {
    (chrono::Local::now() - chrono::Duration::days(days))
        .format("%Y-%m-%d")
        .to_string()
}

pub fn stats_from(rows: &[store::StoredActivity]) -> plan::Stats {
    let cutoff7 = days_ago(7);
    let cutoff28 = days_ago(28);
    let mut s = plan::Stats::default();
    let mut pace_sum = 0.0;
    let mut pace_n = 0.0;
    let mut hr_sum = 0.0;
    let mut hr_n = 0.0;
    let mut weekly: std::collections::BTreeMap<String, f64> = std::collections::BTreeMap::new();

    for a in rows {
        if !is_run_family(a.sport_type) {
            continue;
        }
        if a.date >= cutoff7 {
            s.runs_7d += 1;
            s.km_7d += a.distance_km;
        }
        if a.date >= cutoff28 {
            s.runs_28d += 1;
            s.km_28d += a.distance_km;
            s.longest_km = s.longest_km.max(a.distance_km);
            if a.sport_type == 102 {
                s.trail_km_28d += a.distance_km;
                s.trail_gain_28d += a.gain_m.unwrap_or(0) as f64;
            }
            if let Some(g) = a.gain_m {
                s.total_gain_28d += g as f64;
                s.vert_sessions += 1;
            }
            if a.pace_sec_per_km > 0.0 {
                pace_sum += a.pace_sec_per_km;
                pace_n += 1.0;
            }
            if let Some(h) = a.avg_hr {
                hr_sum += h as f64;
                hr_n += 1.0;
            }
            *weekly.entry(week_key(&a.date)).or_insert(0.0) += a.distance_km;
        }
    }
    if pace_n > 0.0 {
        s.avg_pace_28d = pace_sum / pace_n;
    }
    if hr_n > 0.0 {
        s.avg_hr_28d = hr_sum / hr_n;
    }
    s.weeks = weekly.into_iter().collect();
    s
}

pub fn week_key(date: &str) -> String {
    match chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") {
        Ok(d) => {
            use chrono::Datelike;
            format!("{}W{:02}", d.iso_week().year(), d.iso_week().week())
        }
        Err(_) => date.to_string(),
    }
}

#[derive(Deserialize)]
pub struct RunsQuery {
    pub kind: Option<String>,
    pub days: Option<i64>,
}

pub async fn runs(State(st): St, Query(q): Query<RunsQuery>) -> ApiResult {
    let kind = q.kind.unwrap_or_else(|| "run".into());
    let days = q.days.unwrap_or(90).clamp(1, 730);
    let cutoff = days_ago(days);
    let rows: Vec<store::StoredActivity> = st
        .store
        .lock()
        .unwrap()
        .all()
        .into_iter()
        .filter(|a| a.date >= cutoff && kind_match(&kind, a.sport_type))
        .collect();

    let km: f64 = rows.iter().map(|a| a.distance_km).sum();
    let secs: i64 = rows.iter().map(|a| a.duration_sec).sum();
    let paces: Vec<f64> = rows
        .iter()
        .map(|a| a.pace_sec_per_km)
        .filter(|p| *p > 0.0)
        .collect();
    let hrs: Vec<f64> = rows.iter().filter_map(|a| a.avg_hr.map(|h| h as f64)).collect();
    let avg_pace = if paces.is_empty() {
        0.0
    } else {
        paces.iter().sum::<f64>() / paces.len() as f64
    };
    let avg_hr = if hrs.is_empty() {
        0.0
    } else {
        hrs.iter().sum::<f64>() / hrs.len() as f64
    };
    let longest = rows.iter().map(|a| a.distance_km).fold(0.0, f64::max);
    let total_gain: f64 = rows.iter().filter_map(|a| a.gain_m).map(|g| g as f64).sum();
    let with_vert = rows.iter().filter(|a| a.gain_m.is_some()).count();

    let mut weekly: std::collections::BTreeMap<String, (i64, f64, i64)> = Default::default();
    for a in &rows {
        let e = weekly.entry(week_key(&a.date)).or_insert((0, 0.0, 0));
        e.0 += 1;
        e.1 += a.distance_km;
        e.2 += a.duration_sec;
    }
    let weekly: Vec<Value> = weekly
        .into_iter()
        .map(|(k, (runs, km, secs))| json!({"week": k, "runs": runs, "km": km, "seconds": secs}))
        .collect();

    Ok(Json(json!({
        "kind": kind,
        "days": days,
        "summary": {
            "runs": rows.len(),
            "km": km,
            "total_seconds": secs,
            "avg_pace_sec": avg_pace,
            "avg_hr": avg_hr,
            "longest_km": longest,
            "total_gain_m": total_gain,
            "sessions_with_elevation": with_vert,
        },
        "weekly": weekly,
        "rows": rows,
    })))
}

#[derive(Deserialize)]
pub struct TrendsQuery {
    pub granularity: Option<String>,
    pub kind: Option<String>,
    pub periods: Option<i64>,
}

pub async fn trends(State(st): St, Query(q): Query<TrendsQuery>) -> ApiResult {
    let kind = q.kind.unwrap_or_else(|| "run".into());
    let gran = q.granularity.unwrap_or_else(|| "week".into());
    let periods = q.periods.unwrap_or(12).clamp(1, 60);
    let rows = view_rows(&st);

    let mut buckets: std::collections::BTreeMap<String, (i64, f64, i64, f64, f64, f64, f64)> =
        Default::default();
    for a in rows.iter().filter(|a| kind_match(&kind, a.sport_type)) {
        let key = match gran.as_str() {
            "day" => a.date.clone(),
            "month" => a.date.get(0..7).unwrap_or(&a.date).to_string(),
            "year" => a.date.get(0..4).unwrap_or(&a.date).to_string(),
            _ => week_key(&a.date),
        };
        let e = buckets.entry(key).or_insert((0, 0.0, 0, 0.0, 0.0, 0.0, 0.0));
        e.0 += 1;
        e.1 += a.distance_km;
        e.2 += a.duration_sec;
        if a.pace_sec_per_km > 0.0 {
            e.3 += a.pace_sec_per_km;
            e.4 += 1.0;
        }
        if let Some(h) = a.avg_hr {
            e.5 += h as f64;
        }
        e.6 += a.gain_m.unwrap_or(0) as f64;
    }

    let mut list: Vec<Value> = buckets
        .into_iter()
        .map(|(key, (runs, km, secs, pace_sum, pace_n, hr_sum, gain))| {
            json!({
                "key": key,
                "runs": runs,
                "km": km,
                "seconds": secs,
                "avg_pace_sec": if pace_n > 0.0 { pace_sum / pace_n } else { 0.0 },
                "avg_hr": if runs > 0 { hr_sum / runs as f64 } else { 0.0 },
                "gain_m": gain,
            })
        })
        .collect();
    if list.len() > periods as usize {
        let skip = list.len() - periods as usize;
        list = list.split_off(skip);
    }

    Ok(Json(json!({ "granularity": gran, "kind": kind, "buckets": list })))
}

pub async fn wellness(State(st): St) -> ApiResult {
    let c = client(&st).await?;
    let mut errors: Vec<String> = Vec::new();

    let daily = match c.call_tool("queryDailyHealthData", json!({"days": 14})).await {
        Ok((t, _)) => parsers::daily_health(&t),
        Err(e) => {
            errors.push(format!("daily: {e}"));
            json!({})
        }
    };
    let sleep = match c.call_tool("querySleepOverview", json!({"days": 14})).await {
        Ok((t, _)) => json!(parsers::sleep_overview(&t)),
        Err(e) => {
            errors.push(format!("sleep: {e}"));
            json!([])
        }
    };
    let hrv = match c.call_tool("querySleepHrv", json!({"days": 7})).await {
        Ok((t, _)) => json!(parsers::sleep_hrv(&t)),
        Err(e) => {
            errors.push(format!("hrv: {e}"));
            json!([])
        }
    };
    let rhr = match c.call_tool("queryRestingHeartRate", json!({"days": 14})).await {
        Ok((t, _)) => json!(parsers::daily_hr(&t)),
        Err(e) => {
            errors.push(format!("rhr: {e}"));
            json!([])
        }
    };
    let fitness = match c.call_tool("queryFitnessAssessmentOverview", json!({})).await {
        Ok((t, _)) => parsers::fitness(&t),
        Err(e) => {
            errors.push(format!("fitness: {e}"));
            json!({})
        }
    };
    let recovery = match c.call_tool("queryRecoveryStatus", json!({})).await {
        Ok((t, _)) => parsers::recovery(&t),
        Err(e) => {
            errors.push(format!("recovery: {e}"));
            json!({})
        }
    };
    let load = match c.call_tool("queryTrainingLoadAssessment", json!({"days": 14})).await {
        Ok((t, _)) => json!(parsers::training_load(&t)),
        Err(e) => {
            errors.push(format!("load: {e}"));
            json!([])
        }
    };
    let stress = match c.call_tool("queryStressLevel", json!({"days": 7})).await {
        Ok((t, _)) => json!(parsers::stress(&t)),
        Err(e) => {
            errors.push(format!("stress: {e}"));
            json!([])
        }
    };

    Ok(Json(json!({
        "daily": daily,
        "sleep": sleep,
        "hrv": hrv,
        "rhr": rhr,
        "fitness": fitness,
        "recovery": recovery,
        "load": load,
        "stress": stress,
        "errors": errors,
    })))
}

#[derive(Deserialize)]
pub struct RecommendQuery {
    pub goal: Option<String>,
}

pub async fn recommendations(State(st): St, Query(q): Query<RecommendQuery>) -> ApiResult {
    let goal = q.goal.unwrap_or_else(|| "aerobic".into());
    let rows = view_rows(&st);
    let stats = stats_from(&rows);

    let c = client(&st).await?;
    let fitness = match c.call_tool("queryFitnessAssessmentOverview", json!({})).await {
        Ok((t, _)) => parsers::fitness(&t),
        Err(_) => json!({}),
    };
    let recovery = match c.call_tool("queryRecoveryStatus", json!({})).await {
        Ok((t, _)) => parsers::recovery(&t),
        Err(_) => json!({}),
    };

    Ok(Json(plan::recommend(&goal, &stats, &fitness, &recovery)))
}

#[derive(Deserialize)]
pub struct RouteReq {
    /// GPX mentah (fallback)
    pub gpx: Option<String>,
    /// Titik ringkas [lat, lon, ele, waktu_unix] dari parser di browser
    pub points: Option<Vec<Vec<f64>>>,
    pub target_sec: Option<f64>,
    pub target_pace: Option<f64>,
}

pub async fn route_analyse(Json(req): Json<RouteReq>) -> ApiResult {
    let points = match (&req.points, &req.gpx) {
        (Some(pts), _) if pts.len() >= 10 => pts
            .iter()
            .filter(|p| p.len() >= 2)
            .map(|p| route::TrackPoint {
                lat: p[0],
                lon: p[1],
                ele: p.get(2).copied().unwrap_or(0.0),
                time: p.get(3).copied().filter(|t| *t > 0.0).map(|t| t as i64),
            })
            .collect::<Vec<_>>(),
        (_, Some(gpx)) => route::parse_gpx(gpx),
        _ => Vec::new(),
    };
    if points.len() < 10 {
        return Err(ApiError(anyhow::anyhow!(
            "GPX tidak terbaca / titik terlalu sedikit ({} titik)",
            points.len()
        )));
    }
    let a = route::analyse(&points);
    let strat = route::strategy(&a, req.target_sec, req.target_pace);
    Ok(Json(json!({
        "route": {
            "points": a.points,
            "distance_km": a.distance_km,
            "gain_m": a.gain_m,
            "loss_m": a.loss_m,
            "min_ele": a.min_ele,
            "max_ele": a.max_ele,
            "duration_sec": a.duration_sec,
            "avg_pace_sec": a.avg_pace_sec,
            "profile": a.profile,
            "climbs": a.climbs.iter().map(|(s, e, g, gr)| json!({"start_km": s, "end_km": e, "gain_m": g, "avg_grade_pct": gr})).collect::<Vec<_>>(),
            "splits": a.splits.iter().map(|s| json!({"km": s.km, "gain_m": s.gain_m, "loss_m": s.loss_m, "grade_pct": s.grade_pct})).collect::<Vec<_>>(),
        },
        "strategy": strat,
    })))
}

// ---------- pilihan sumber data + Strava ----------

use crate::strava;

pub async fn source_get(State(st): St) -> ApiResult {
    let active = active_source(&st.data_dir);
    let (coros_count, strava_count) = st.store.lock().unwrap().counts();
    let coros_connected = oauth::load_token(&st.data_dir).is_some();
    let sv = strava::status(&st.data_dir, &st.strava_redirect);
    Ok(Json(json!({
        "active": active,
        "sources": [
            { "id": "coros", "label": "COROS", "connected": coros_connected, "count": coros_count },
            { "id": "strava", "label": "Strava", "connected": sv.connected, "count": strava_count }
        ]
    })))
}

#[derive(Deserialize)]
pub struct SourceReq {
    pub source: String,
}

pub async fn source_set(State(st): St, Json(req): Json<SourceReq>) -> ApiResult {
    let chosen = match req.source.as_str() {
        "coros" | "strava" | "both" => req.source.clone(),
        other => return Err(ApiError(anyhow::anyhow!("sumber tidak dikenal: {other}"))),
    };
    save_source(&st.data_dir, &chosen)?;
    Ok(Json(json!({ "ok": true, "active": chosen })))
}

pub async fn strava_status_h(State(st): St) -> ApiResult {
    let status = strava::status(&st.data_dir, &st.strava_redirect);
    Ok(Json(serde_json::to_value(status)?))
}

#[derive(Deserialize)]
pub struct StravaConfigReq {
    pub client_id: String,
    pub client_secret: String,
}

pub async fn strava_config(State(st): St, Json(req): Json<StravaConfigReq>) -> ApiResult {
    let app = strava::StravaApp {
        client_id: req.client_id.trim().to_string(),
        client_secret: req.client_secret.trim().to_string(),
    };
    if app.client_id.is_empty() || app.client_secret.is_empty() {
        return Err(ApiError(anyhow::anyhow!("Client ID dan Client Secret wajib diisi")));
    }
    strava::save_app(&st.data_dir, &app)?;
    let status = strava::status(&st.data_dir, &st.strava_redirect);
    Ok(Json(json!({ "ok": true, "status": status })))
}

pub async fn strava_auth_url(State(st): St) -> ApiResult {
    let app = strava::load_app(&st.data_dir);
    if app.client_id.trim().is_empty() || app.client_secret.trim().is_empty() {
        return Err(ApiError(anyhow::anyhow!(
            "Isi Client ID dan Client Secret Strava lebih dulu (strava.com/settings/api)"
        )));
    }
    let state = format!("{:016x}", rand::random::<u64>());
    *st.strava_state.lock().unwrap() = Some(state.clone());
    Ok(Json(json!({
        "url": strava::authorize_url(&app, &st.strava_redirect, &state),
        "redirect_uri": st.strava_redirect,
    })))
}

#[derive(Deserialize)]
pub struct StravaCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub scope: Option<String>,
}

pub async fn strava_callback(State(st): St, Query(q): Query<StravaCallbackQuery>) -> Response {
    let page = |ok: bool, msg: String| {
        axum::response::Html(strava::callback_page(ok, &msg)).into_response()
    };

    if let Some(err) = q.error {
        return page(false, format!("Strava menolak permintaan: {err}"));
    }
    let (Some(code), Some(state)) = (q.code, q.state) else {
        return page(false, "Parameter code/state tidak lengkap.".into());
    };
    let expected = st.strava_state.lock().unwrap().clone();
    if expected.as_deref() != Some(state.as_str()) {
        return page(false, "State OAuth tidak cocok. Ulangi dari menu Koneksi.".into());
    }
    if let Some(scope) = &q.scope {
        if !scope.contains("activity:read") {
            return page(
                false,
                "Izin activity:read tidak diberikan, jadi aktivitas tidak bisa dibaca.".into(),
            );
        }
    }

    let app = strava::load_app(&st.data_dir);
    match strava::exchange_code(&st.http, &app, &code).await {
        Ok(token) => {
            let name = token.athlete_name.clone().unwrap_or_else(|| "atlet Strava".into());
            if let Err(e) = strava::save_token(&st.data_dir, &token) {
                return page(false, format!("Token diterima tapi gagal disimpan: {e:#}"));
            }
            *st.strava_state.lock().unwrap() = None;
            page(true, format!("Terhubung sebagai {name}. Sinkronkan data dari menu Koneksi."))
        }
        Err(e) => page(false, format!("{e:#}")),
    }
}

pub async fn strava_logout(State(st): St) -> ApiResult {
    strava::clear_token(&st.data_dir)?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct StravaSyncReq {
    pub days: Option<i64>,
}

pub async fn strava_sync(State(st): St, Json(req): Json<StravaSyncReq>) -> ApiResult {
    let days = req.days.unwrap_or(730).clamp(1, 1460);
    let token = strava::valid_token(&st.http, &st.data_dir).await?;
    let after = chrono::Utc::now().timestamp() - days * 86_400;
    let raw = strava::fetch_activities(&st.http, &token, after, 10).await?;
    let rows: Vec<store::StoredActivity> = raw.iter().filter_map(strava::map_activity).collect();
    let count = rows.len();
    let saved = st.store.lock().unwrap().upsert(rows)?;
    Ok(Json(json!({
        "ok": true,
        "fetched": count,
        "saved": saved,
        "days": days,
        "athlete": token.athlete_name,
    })))
}
