#!/usr/bin/env bash
# Deploy frontend ke GitHub Pages memakai Personal Access Token.
#
# Token dibaca dari file (JANGAN ditaruh di repo):
#   Windows: %USERPROFILE%\.runninglab_gh_token
#   atau env: RUNNINGLAB_GH_TOKEN
#
# Token cukup punya scope `repo` (classic) atau izin Contents + Pages + Administration (fine-grained).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO_NAME="${REPO_NAME:-runninglab}"

TOKEN="${RUNNINGLAB_GH_TOKEN:-}"
if [ -z "$TOKEN" ] && [ -f "$HOME/.runninglab_gh_token" ]; then
  TOKEN="$(tr -d '\r\n' < "$HOME/.runninglab_gh_token")"
fi
if [ -z "$TOKEN" ]; then
  echo "[deploy] token tidak ditemukan. Simpan dulu ke $HOME/.runninglab_gh_token"
  exit 2
fi

API="https://api.github.com"
auth() { curl -sS -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" "$@"; }

OWNER="$(auth "$API/user" | python -c "import json,sys;print(json.load(sys.stdin).get('login',''))")"
if [ -z "$OWNER" ]; then
  echo "[deploy] token tidak valid atau kedaluwarsa."
  exit 3
fi
echo "[deploy] akun: $OWNER, repo: $REPO_NAME"

# 1. buat repo kalau belum ada
if ! auth -o /dev/null -w "%{http_code}" "$API/repos/$OWNER/$REPO_NAME" | grep -q 200; then
  echo "[deploy] membuat repo publik $OWNER/$REPO_NAME"
  auth -X POST "$API/user/repos" -d "{\"name\":\"$REPO_NAME\",\"private\":false,\"description\":\"Fajar's Running Lab, dashboard data lari COROS\"}" >/dev/null
fi

# 2. push source ke main
cd "$ROOT"
[ -d .git ] || { git init -q; git branch -M main; }
git add -A
git -c user.email="fajar@local" -c user.name="Fajar" commit -qm "Fajar's Running Lab" >/dev/null 2>&1 || echo "[deploy] tidak ada perubahan source"
PUSH_URL="https://x-access-token:$TOKEN@github.com/$OWNER/$REPO_NAME.git"
git push "$PUSH_URL" main:main --force --quiet

# 3. build untuk base /<repo>/
echo "[deploy] build frontend (base /$REPO_NAME/)"
cd "$ROOT/frontend"
MSYS_NO_PATHCONV=1 VITE_BASE="/$REPO_NAME/" VITE_API_BASE="${VITE_API_BASE:-}"   npx vite build --outDir dist-pages >/dev/null
touch dist-pages/.nojekyll

# 4. push hasil build ke gh-pages
echo "[deploy] push gh-pages"
cd dist-pages
rm -rf .git
git init -q
git checkout -q -b gh-pages
git add -A
git -c user.email="fajar@local" -c user.name="Fajar" commit -qm "deploy $(date -u +%Y-%m-%dT%H:%M:%SZ)" >/dev/null
git push -f "$PUSH_URL" gh-pages:gh-pages --quiet

# 5. aktifkan Pages dari branch gh-pages
echo "[deploy] mengaktifkan GitHub Pages"
CODE="$(auth -o /dev/null -w "%{http_code}" "$API/repos/$OWNER/$REPO_NAME/pages")"
if [ "$CODE" = "404" ]; then
  auth -X POST "$API/repos/$OWNER/$REPO_NAME/pages" -d '{"source":{"branch":"gh-pages","path":"/"}}' >/dev/null
else
  auth -X PUT "$API/repos/$OWNER/$REPO_NAME/pages" -d '{"source":{"branch":"gh-pages","path":"/"}}' >/dev/null
fi

echo "[deploy] selesai: https://$OWNER.github.io/$REPO_NAME/"
