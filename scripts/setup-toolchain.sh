#!/usr/bin/env bash
# Install MinGW-w64 (linker untuk Rust GNU toolchain) + rustup, tanpa Visual Studio.
set -u
LOG_PREFIX="[toolchain]"

echo "$LOG_PREFIX start $(date)"

# 1) MinGW-w64 via winget (UCRT, POSIX threads)
if ! ls /c/Users/*/AppData/Local/Microsoft/WinGet/Packages/BrechtSanders.WinLibs.POSIX.UCRT* >/dev/null 2>&1; then
  echo "$LOG_PREFIX installing MinGW-w64 (winget)..."
  winget install --id BrechtSanders.WinLibs.POSIX.UCRT --exact \
    --accept-package-agreements --accept-source-agreements --disable-interactivity 2>&1
else
  echo "$LOG_PREFIX MinGW-w64 sudah terpasang"
fi

MINGW_BIN=$(find /c/Users/*/AppData/Local/Microsoft/WinGet/Packages -maxdepth 4 -type d -name bin -path "*WinLibs*mingw64*" 2>/dev/null | head -1)
echo "$LOG_PREFIX mingw bin = ${MINGW_BIN:-TIDAK DITEMUKAN}"
if [ -n "${MINGW_BIN:-}" ]; then
  export PATH="$MINGW_BIN:$PATH"
  echo "$LOG_PREFIX gcc: $("$MINGW_BIN/gcc.exe" --version 2>&1 | head -1)"
  echo "$MINGW_BIN" > /c/Users/IT\ PMPUPO/coros-dash/scripts/.mingw-bin
fi

# 2) rustup
if [ -x "$HOME/.cargo/bin/rustup.exe" ]; then
  echo "$LOG_PREFIX rustup sudah ada"
else
  echo "$LOG_PREFIX downloading rustup-init.exe..."
  curl -sSL -m 300 -o /tmp/rustup-init.exe https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-gnu/rustup-init.exe
  echo "$LOG_PREFIX running rustup-init (gnu host)..."
  /tmp/rustup-init.exe -y --default-host x86_64-pc-windows-gnu \
    --profile minimal --default-toolchain stable 2>&1
fi

export PATH="$HOME/.cargo/bin:$PATH"
echo "$LOG_PREFIX rustc: $(rustc --version 2>&1)"
echo "$LOG_PREFIX cargo: $(cargo --version 2>&1)"
echo "$LOG_PREFIX selesai $(date)"
