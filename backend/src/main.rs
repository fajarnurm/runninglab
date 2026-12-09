use std::sync::{Arc, Mutex};

use anyhow::Context;
use axum::{
    extract::DefaultBodyLimit,
    routing::{get, post},
    Router,
};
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

    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .context("folder home tidak ditemukan")?;
    let data_dir = std::path::PathBuf::from(home).join(".coros-dash");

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
        .route("/schedule/list", get(api::schedule_list))
        .with_state(state.clone());

    let index = format!("{frontend_dir}/index.html");
    let app = Router::new()
        .nest("/api", api)
        .fallback_service(ServeDir::new(&frontend_dir).not_found_service(ServeFile::new(index)))
        .layer(CorsLayer::permissive())
        // paling luar, supaya ikut menempel pada respons preflight OPTIONS dari CORS
        .layer(axum::middleware::from_fn(allow_private_network));

    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    tracing::info!("COROS Dash backend di http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
