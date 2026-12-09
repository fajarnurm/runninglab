//! Klien MCP (streamable HTTP, JSON-RPC 2.0) untuk server COROS.
use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct McpClient {
    http: reqwest::Client,
    url: String,
    auth: String,
    session_id: Arc<Mutex<Option<String>>>,
}

fn parse_body(content_type: &str, body: &str) -> Result<Value> {
    if content_type.contains("text/event-stream") {
        // Ambil payload JSON terakhir dari stream SSE.
        let mut last: Option<Value> = None;
        for line in body.lines() {
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if let Ok(v) = serde_json::from_str::<Value>(data) {
                    last = Some(v);
                }
            }
        }
        last.ok_or_else(|| anyhow!("stream SSE tanpa payload JSON"))
    } else {
        serde_json::from_str(body).with_context(|| format!("respons MCP bukan JSON: {}", truncate(body, 300)))
    }
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

impl McpClient {
    pub fn new(http: reqwest::Client, url: String, auth: String) -> Self {
        Self {
            http,
            url,
            auth,
            session_id: Arc::new(Mutex::new(None)),
        }
    }

    async fn rpc(&self, id: u64, method: &str, params: Option<Value>) -> Result<Value> {
        let mut req = self
            .http
            .post(&self.url)
            .header("Authorization", &self.auth)
            .header("Accept", "application/json, text/event-stream")
            .header("Content-Type", "application/json")
            .json(&json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params.unwrap_or_else(|| json!({})),
            }));
        if let Some(sid) = self.session_id.lock().unwrap().clone() {
            req = req.header("Mcp-Session-Id", sid);
        }

        let resp = req.send().await.with_context(|| format!("MCP {method} gagal dikirim"))?;
        if let Some(sid) = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
        {
            *self.session_id.lock().unwrap() = Some(sid.to_string());
        }
        let status = resp.status();
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let body = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!("MCP {method} HTTP {status}: {}", truncate(&body, 500));
        }
        let payload = parse_body(&ct, &body)?;
        if let Some(err) = payload.get("error") {
            bail!("MCP {method} error: {err}");
        }
        payload
            .get("result")
            .cloned()
            .ok_or_else(|| anyhow!("MCP {method} tanpa result"))
    }

    pub async fn initialize(&self) -> Result<()> {
        self.rpc(
            1,
            "initialize",
            Some(json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "coros-dash", "version": "0.1.0" },
            })),
        )
        .await?;
        Ok(())
    }

    pub async fn list_tools(&self) -> Result<Vec<Value>> {
        self.initialize().await?;
        let mut tools = Vec::new();
        let mut cursor: Option<String> = None;
        let mut id = 2u64;
        loop {
            let params = match &cursor {
                Some(c) => json!({ "cursor": c }),
                None => json!({}),
            };
            let result = self.rpc(id, "tools/list", Some(params)).await?;
            if let Some(arr) = result.get("tools").and_then(|v| v.as_array()) {
                tools.extend(arr.iter().cloned());
            }
            match result.get("nextCursor").and_then(|v| v.as_str()) {
                Some(next) if !next.is_empty() => {
                    cursor = Some(next.to_string());
                    id += 1;
                }
                _ => break,
            }
        }
        Ok(tools)
    }

    /// Panggil tool dan kembalikan teks gabungan dari `content`.
    pub async fn call_tool(&self, name: &str, arguments: Value) -> Result<(String, Value)> {
        self.initialize().await?;
        let result = self
            .rpc(
                2,
                "tools/call",
                Some(json!({ "name": name, "arguments": arguments })),
            )
            .await?;
        let text = result
            .get("content")
            .and_then(|c| c.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|i| i.get("text").and_then(|t| t.as_str()))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
        Ok((text, result))
    }
}
