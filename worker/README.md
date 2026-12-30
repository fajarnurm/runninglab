# Backend JS: Cloudflare Worker + D1

Backend baru untuk Fajar's Running Lab. Tidak perlu laptop menyala, tidak ada proses lokal,
dan setiap pengunjung login sendiri lewat COROS atau Strava.

- Runtime: Cloudflare Workers (TypeScript, Web API standar)
- Database: D1 (SQLite) untuk user, sesi, token, dan cache aktivitas
- MCP COROS: `https://mcp.coros.com/mcp` (OAuth 2.0 + PKCE + dynamic client registration)
- Strava: API v3 (OAuth 2.0, read-only)

## Isi folder

| Berkas | Fungsi |
| --- | --- |
| `src/index.ts` | Router HTTP, auth, sinkronisasi, agregasi |
| `src/mcp.ts` | Klien MCP (JSON-RPC, streamable HTTP) |
| `src/coros.ts` | OAuth COROS: registrasi klien, PKCE, sesi login CLI, refresh token |
| `src/strava.ts` | OAuth Strava dan pembacaan aktivitas |
| `src/parsers.ts` | Parser keluaran teks tool COROS |
| `src/health.ts` | Parser data kesehatan (tidur, HRV, RHR, stress, load, fitness, recovery) |
| `src/plan.ts` | Rekomendasi menu latihan dari data aktivitas + fitness |
| `src/route.ts` | Analisis GPX/titik rute dan strategi pace per grade |
| `src/store.ts` | Query D1: sesi, token, cache, preferensi sumber |
| `schema.sql` | Skema D1 (idempoten) |

## Alur login pengguna

1. Pengunjung klik **Masuk dengan COROS**. Worker mendaftarkan klien OAuth, membuat sesi login
   CLI, lalu mengembalikan `login_url`.
2. Pengguna membuka `login_url` di browser mana pun dan menyetujui akses.
3. Frontend memanggil `/api/auth/login/poll`; Worker mengambil tiket, menukarnya menjadi token,
   dan menyimpannya untuk user tersebut. Password COROS tidak pernah menyentuh server.
4. Strava memakai alur redirect biasa: `/api/strava/login` → Strava → `/api/strava/callback`,
   lalu pengguna dikembalikan ke frontend dengan `#session=<token>`.

Sesi dashboard berupa token acak yang disimpan di localStorage dan dikirim sebagai
`Authorization: Bearer <token>`.

## Endpoint

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/health` | status + daftar fitur yang didukung |
| GET | `/api/auth/status` | status sesi dan provider yang terhubung |
| POST | `/api/auth/login/start` | mulai login COROS, dapat `login_url` + `state` |
| POST | `/api/auth/login/poll` | cek dan selesaikan login COROS |
| POST | `/api/auth/logout` | `{provider:"coros"\|"strava"}` |
| GET | `/api/strava/status` | terkonfigurasi/terhubung/atlet |
| GET | `/api/strava/login` | redirect ke otorisasi Strava |
| GET | `/api/strava/callback` | tukar code jadi token, kembali ke frontend |
| POST | `/api/sync` | tarik aktivitas COROS (`{days}`) |
| POST | `/api/strava/sync` | tarik aktivitas Strava (`{days}`) |
| GET/POST | `/api/source` | pilihan sumber: coros, strava, both |
| GET | `/api/stored` | cache aktivitas (mengikuti pilihan sumber) |
| GET | `/api/summary` | agregat N hari |
| GET | `/api/runs` | ringkasan + baris lari |
| GET | `/api/trends` | bucket harian/mingguan/bulanan/tahunan |
| GET | `/api/wellness` | tidur, HRV, RHR, stress, beban latihan, fitness, recovery (8 tool MCP) |
| GET | `/api/recommendations` | menu latihan menurut data + fitness + recovery (`?goal=`) |
| POST | `/api/route/analyse` | `{points:[[lat,lon,ele,time]], target_sec?, target_pace?}` → analisis rute + strategi race |
| GET | `/api/tools` | katalog tool MCP COROS |

## Deploy (sekali saja)

```bash
cd worker
npm install
npx wrangler login                 # buka browser, login akun Cloudflare Anda
cp wrangler.example.toml wrangler.toml

npx wrangler d1 create runninglab  # salin database_id ke wrangler.toml
npx wrangler d1 execute runninglab --remote --file=schema.sql

npx wrangler secret put STRAVA_CLIENT_ID
npx wrangler secret put STRAVA_CLIENT_SECRET

npx wrangler deploy                # menghasilkan https://runninglab-api.<subdomain>.workers.dev
```

Setelah deploy, di aplikasi Strava (https://www.strava.com/settings/api) isi
**Authorization Callback Domain** dengan `<subdomain>.workers.dev`.
Set `FRONTEND_URL` di `wrangler.toml` ke alamat frontend milik Anda sebelum deploy Worker.
Repository ini tidak menyediakan API bersama; tiap deployer memakai Worker dan database D1 sendiri.

Lalu bangun frontend menunjuk ke Worker tersebut:

```bash
cd ../frontend
MSYS_NO_PATHCONV=1 VITE_BASE="/runninglab/" \
  VITE_API_BASE="https://runninglab-api.<subdomain>.workers.dev" \
  npx vite build --outDir dist-pages
```

`VITE_API_BASE` harus menunjuk ke URL Worker milik Anda. Menu Connection tidak menyediakan
input alamat backend; ubah variabel build lalu build ulang frontend jika URL Worker berubah.

## Uji lokal

```bash
cd worker
npx wrangler d1 execute runninglab --local --file=schema.sql
npx wrangler dev --local --port 8788
```

Frontend lokal: `VITE_API_BASE=http://127.0.0.1:8788 npm run build`.

## Catatan biaya dan batas

- Free plan Workers: 100.000 request/hari, D1 5 juta baris dibaca/hari. Untuk satu pengguna
  harian ini jauh di bawah batas.
- Token COROS/Strava disimpan di D1 dalam bentuk apa adanya. Jangan bagikan akses ke database;
  untuk pemakaian pribadi ini setara dengan menyimpan token di laptop.
- Strava membatasi aplikasi untuk pemakaian pribadi. Kalau nanti dibuka untuk banyak orang,
  pakai Strava MCP resmi yang berbasis langganan.
