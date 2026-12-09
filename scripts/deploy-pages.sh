#!/usr/bin/env bash
# Deploy frontend ke GitHub Pages: https://<user>.github.io/runninglab/
#
# Backend Rust TIDAK ikut ter-deploy (Pages hanya file statis). UI statis akan
# memanggil backend lokal di http://127.0.0.1:8787, jadi jalankan
# `bash scripts/run.sh` di laptop sebelum memakai dashboard versi online.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO_NAME="${REPO_NAME:-runninglab}"
PATH="/c/Program Files/GitHub CLI:$PATH"

if ! command -v gh >/dev/null 2>&1; then
  echo "[deploy] gh (GitHub CLI) belum ada. Pasang dulu: winget install --id GitHub.cli"
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "[deploy] BUTUH LOGIN GITHUB. Jalankan sekali: gh auth login --web"
  exit 2
fi

gh auth setup-git >/dev/null 2>&1 || true
OWNER="$(gh api user -q .login)"
echo "[deploy] akun: $OWNER, repo: $REPO_NAME"

cd "$ROOT"
if [ ! -d .git ]; then
  git init -q
  git branch -M main
fi

if ! gh repo view "$OWNER/$REPO_NAME" >/dev/null 2>&1; then
  echo "[deploy] membuat repo $OWNER/$REPO_NAME"
  gh repo create "$REPO_NAME" --public --description "Fajar's Running Lab, dashboard data lari COROS" >/dev/null
fi

git add -A
git commit -qm "Fajar's Running Lab" >/dev/null 2>&1 || echo "[deploy] tidak ada perubahan source"
git remote remove origin >/dev/null 2>&1 || true
git remote add origin "https://github.com/$OWNER/$REPO_NAME.git"
git push -u origin main --quiet

echo "[deploy] build frontend untuk base /$REPO_NAME/"
cd "$ROOT/frontend"
VITE_BASE="/$REPO_NAME/" npm run build >/dev/null
touch dist/.nojekyll

echo "[deploy] push hasil build ke branch gh-pages"
cd dist
rm -rf .git
git init -q
git checkout -q -b gh-pages
git add -A
git commit -qm "deploy $(date -u +%Y-%m-%dT%H:%M:%SZ)" >/dev/null
git push -f "https://github.com/$OWNER/$REPO_NAME.git" gh-pages --quiet

echo "[deploy] mengaktifkan GitHub Pages"
gh api -X POST "repos/$OWNER/$REPO_NAME/pages" -f "source[branch]=gh-pages" -f "source[path]=/" >/dev/null 2>&1 ||
  gh api -X PUT "repos/$OWNER/$REPO_NAME/pages" -f "source[branch]=gh-pages" -f "source[path]=/" >/dev/null 2>&1 || true

echo "[deploy] selesai: https://$OWNER.github.io/$REPO_NAME/"
echo "[deploy] jalankan backend lokal (bash scripts/run.sh) lalu buka URL di atas."
