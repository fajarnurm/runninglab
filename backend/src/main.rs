use std::sync::{Arc, Mutex};

use anyhow::Context;
use axum::{
    extract::DefaultBodyLimit,
    routing::{get, post},
    Router,
};
use axum::response::IntoResponse;
use tower_http::{
    cors::CorsLayer,
    services::{ServeDir, ServeFile},
};

mod api;
mod mcp;
mod oauth;
mod parsers;
mod plan;
mod route;
mod store;
mod strava;

pub struct AppState {
    pub http: reqwest::Client,
    pub issuer: String,
    pub mcp_url: String,
    pub redirect_uri: String,
    pub client_name: String,
    pub scopes: String,
    pub data_dir: std::path::PathBuf,
    pub store: Mutex<store::Store>,
    pub pending: Mutex<Option<oauth::PendingLogin>>,
    /// redirect URI OAuth Strava (harus sama persis dengan yang didaftarkan di Strava)
    pub strava_redirect: String,
    /// state OAuth Strava yang sedang menunggu callback
    pub strava_state: Mutex<Option<String>>,
    /// bila diisi (env API_TOKEN), semua /api wajib header Authorization: Bearer <token>
    pub api_token: Option<String>,
}

/// Penjaga sederhana untuk backend yang dipasang di internet. Bila API_TOKEN
/// tidak diisi, penjaga ini tidak berlaku (pemakaian lokal tetap tanpa token).
async fn guard_api_token(
    axum::extract::State(state): axum::extract::State<Arc<AppState>>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let Some(expected) = state.api_token.as_deref() else {
        return next.run(req).await;
    };
    let path = req.uri().path().to_string();
    let open = path == "/api/health" || path == "/api/strava/callback";
    if open {
        return next.run(req).await;
    }
    let sent = req
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if sent == expected {
        next.run(req).await
    } else {
        (
            axum::http::StatusCode::UNAUTHORIZED,
            axum::Json(serde_json::json!({
                "error": "Token backend tidak cocok. Isi token di menu Koneksi > Alamat backend."
            })),
        )
            .into_response()
    }
}

/// Chrome mengirim preflight Private Network Access saat halaman HTTPS publik
/// memanggil http://127.0.0.1. Tanpa header ini, UI di GitHub Pages tidak bisa
/// menghubungi backend lokal.
async fn allow_private_network(
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut res = next.run(req).await;
    res.headers_mut().insert(
        axum::http::HeaderName::from_static("access-control-allow-private-network"),
        axum::http::HeaderValue::from_static("true"),
    );
    res
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,coros_dash=debug".into()),
        )
        .init();

    let gateway = std::env::var("COROS_ISSUER").unwrap_or_else(|_| "https://mcp.coros.com".into());
    let gateway = gateway.trim_end_matches('/').to_string();
    let redirect_uri = std::env::var("COROS_REDIRECT_URI")
        .unwrap_or_else(|_| "http://127.0.0.1:43123/callback".into());
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8787);
    let frontend_dir = std::env::var("FRONTEND_DIR").unwrap_or_else(|_| "../frontend/dist".into());
    let strava_redirect = std::env::var("STRAVA_REDIRECT_URI")
        .unwrap_or_else(|_| format!("http://127.0.0.1:{port}/api/strava/callback"));

    let data_dir = match std::env::var("DATA_DIR") {
        Ok(dir) if !dir.trim().is_empty() => std::path::PathBuf::from(dir),
        _ => {
            let home = std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .context("folder home tidak ditemukan")?;
            std::path::PathBuf::from(home).join(".coros-dash")
        }
    };

    let http = reqwest::Client::builder()
        .user_agent("coros-dash/0.1")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(60))
        .build()?;

    std::fs::create_dir_all(&data_dir)?;

    // Gateway -> cluster regional (cn/eu/us)
    let issuer = oauth::resolve_issuer(&http, &gateway).await;
    // MCP tetap lewat gateway (mcp.coros.com/mcp); issuer regional hanya untuk OAuth.
    let mcp_url = std::env::var("COROS_MCP_URL").unwrap_or_else(|_| format!("{gateway}/mcp"));
    tracing::info!("gateway {gateway} -> issuer {issuer} (MCP: {mcp_url})");

    let store = store::Store::load(data_dir.join("activities.json"));
    tracing::info!("cache lokal: {} aktivitas", store.len());

    let state = Arc::new(AppState {
        http,
        issuer,
        mcp_url,
        redirect_uri,
        client_name: "COROS Dash (Rust)".into(),
        scopes: "openid offline_access mcp.tools".into(),
        data_dir,
        store: Mutex::new(store),
        pending: Mutex::new(None),
        strava_redirect,
        strava_state: Mutex::new(None),
        api_token: std::env::var("API_TOKEN").ok().filter(|t| !t.trim().is_empty()),
    });

    let api = Router::new()
        .route("/health", get(api::health))
        .route("/auth/status", get(api::auth_status))
        .route("/auth/login/start", post(api::login_start))
        .route("/auth/login/poll", post(api::login_poll))
        .route("/auth/logout", post(api::logout))
        .route("/tools", get(api::tools))
        .route("/activities", get(api::activities))
        .route("/activities/detail", get(api::activity_detail))
        .route("/daily", get(api::daily))
        .route("/sync", post(api::sync))
        .route("/summary", get(api::summary))
        .route("/stored", get(api::stored))
        .route("/runs", get(api::runs))
        .route("/trends", get(api::trends))
        .route("/wellness", get(api::wellness))
        .route("/recommendations", get(api::recommendations))
        .route(
            "/route/analyse",
            post(api::route_analyse).layer(DefaultBodyLimit::max(32 * 1024 * 1024)),
        )
        .route("/sync/elevation", post(api::sync_elevation))
        .route("/schedule", post(api::schedule_create))
        .route("/schedule/list", get(api::schedule_list)             )
        .route("/source", get(api::source_get).post(api::source_set))
        .route("/strava/status", get(api::strava_status_h))
        .route("/strava/config", post(api::strava_config))
        .route("/strava/auth/url", get(api::strava_auth_url))
        .route("/strava/callback", get(api::strava_callback))
        .route("/strava/logout", post(api::strava_logout))
        .route("/strava/sync", post(api::strava_sync))
        .with_state(state.clone());

    let index = format!("{frontend_dir}/index.html");
    let app = Router::new()
        .nest("/api", api)
        .fallback_service(ServeDir::new(&frontend_dir).not_found_service(ServeFile::new(index)))
        .layer(CorsLayer::permissive())
        // paling luar, supaya ikut menempel pada respons preflight OPTIONS dari CORS
        .layer(axum::middleware::from_fn(allow_private_network))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            guard_api_token,
        ));

    let host: std::net::IpAddr = std::env::var("BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1".into())
        .parse()
        .unwrap_or(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    let addr = std::net::SocketAddr::new(host, port);
    tracing::info!("COROS Dash backend di http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
