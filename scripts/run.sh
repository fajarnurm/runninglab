#!/usr/bin/env bash
# Jalankan COROS Dash (backend Rust menyajikan frontend/dist + API).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

export PATH="$ROOT/tools/zig:$ROOT/tools/mingw/ucrt64/bin:$HOME/.cargo/bin:$PATH"
export RUST_LOG="${RUST_LOG:-info,coros_dash=debug}"
export PORT="${PORT:-8787}"

if [ ! -f "$ROOT/frontend/dist/index.html" ]; then
  echo "frontend/dist belum ada. Build dulu: cd frontend && npm install && npm run build"
  exit 1
fi

BIN="$ROOT/backend/target/debug/coros-dash.exe"
if [ ! -x "$BIN" ]; then
  echo "binari belum ada, build dulu: bash scripts/build.sh"
  exit 1
fi

echo "COROS Dash -> http://127.0.0.1:$PORT"
cd "$ROOT/backend"
FRONTEND_DIR="$ROOT/frontend/dist" exec "$BIN"
