#!/usr/bin/env bash
# Build backend COROS Dash (Rust, host x86_64-pc-windows-gnu).
#
# Kenapa konfigurasinya begini:
# - Linker final: rust-lld (bawaan rustup). GNU ld dari binutils MSYS2 crash
#   (exit 0xc0000005) saat me-link 250+ rlib di mesin ini.
# - rustc tetap butuh `dlltool.exe` untuk membuat import library (fitur
#   raw-dylib). dlltool bawaan binutils 2.47 menghasilkan simbol `_head_*`
#   yang tidak dikenal rust-lld, jadi dipakai `zig dlltool` (llvm-dlltool)
#   lewat wrapper di tools/zig/dlltool.exe.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

export PATH="$ROOT/tools/zig:$ROOT/tools/mingw/ucrt64/bin:$HOME/.cargo/bin:$PATH"

if ! command -v dlltool >/dev/null 2>&1 && [ ! -x "$ROOT/tools/zig/dlltool.exe" ]; then
  echo "[build] dlltool.exe belum ada di tools/zig (lihat README bagian Toolchain)"
  exit 1
fi

mkdir -p "$ROOT/backend/.cargo"
printf '[target.x86_64-pc-windows-gnu]\nlinker = "rust-lld"\n' > "$ROOT/backend/.cargo/config.toml"

cd "$ROOT/backend"
cargo build "$@"
echo "[build] binari: $ROOT/backend/target/debug/coros-dash.exe"
