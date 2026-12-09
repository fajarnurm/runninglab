# Fajar's Running Lab

Dashboard latihan lari: frontend statis (React + Vite) dan backend **Cloudflare Worker + D1**
(TypeScript). Setiap pengunjung login sendiri lewat COROS atau Strava; tidak ada proses yang
harus dijalankan di laptop.

- Backend aktif: `worker/` - lihat [worker/README.md](worker/README.md)
- Backend Rust di `backend/` adalah versi lama yang tetap bisa dipakai lokal (arsip/referensi)

Dashboard data lari dari COROS. Backend **Rust (axum)** + frontend **React/Vite**, data diambil lewat
**MCP resmi COROS** (`https://mcp.coros.com/mcp`) dengan OAuth 2.0 + PKCE.

```
coros-dash/
├── backend/            Rust: axum API + OAuth COROS + MCP client + cache JSON
│   ├── src/main.rs     entrypoint, routing, state
│   ├── src/oauth.rs    dynamic client registration, CLI login session, token, refresh
│   ├── src/mcp.rs      klien MCP (JSON-RPC 2.0 / streamable HTTP, dukung SSE)
│   ├── src/api.rs      endpoint dashboard + parser output tool COROS
│   └── src/store.rs    cache aktivitas (JSON, tanpa dependensi C)
├── frontend/           React + Vite + Recharts
├── tools/              toolchain MinGW (lokal, tidak masuk PATH global)
└── scripts/            setup-toolchain.sh, run.sh, dev.sh
```

## Prasyarat

- Rust (terpasang di `~/.cargo/bin`, host `x86_64-pc-windows-gnu`)
- MinGW-w64 sebagai linker (`tools/winlibs/mingw64/bin` atau `tools/mingw/ucrt64/bin`)
- Node.js 20+ untuk build frontend
- Akun COROS

## antislop

Project ini memakai rulebook antislop (`npx antislop-ai`, versi 4.1.0) untuk kerja UI dan teks:

- Skill terpasang di `.pi/skills`, `.claude/skills`, `.codex/skills` (antislop, antislop-code, antislop-ui, antislop-copywriting)
- Pointer di `AGENTS.md` dan `CLAUDE.md`
- Update rulenya: `npx antislop-ai --update`

Konsekuensi yang sudah diterapkan: tanpa emoji dekoratif, tanpa karakter em dash pada teks aplikasi,
permukaan datar (tanpa gradient dekoratif), tanpa stripe kiri dekoratif, target sentuh 44px di mobile.

## Toolchain (khusus mesin ini)

Tidak ada Visual Studio Build Tools, jadi dipakai host `x86_64-pc-windows-gnu`:

| Bagian | Yang dipakai | Catatan |
|---|---|---|
| rustc/cargo | `rustup` + `stable-gnu` | di `%USERPROFILE%\.cargo\bin` |
| Linker final | `rust-lld` | `backend/.cargo/config.toml` |
| `dlltool` | `tools/zig/dlltool.exe` (wrapper → `zig dlltool`) | rustc butuh `dlltool.exe`, `llvm-dlltool` kompatibel dengan lld |
| gcc/binutils | `tools/mingw/ucrt64/bin` (dari mirror MSYS2) | hanya untuk compile wrapper & util; `ld`-nya **crash** jika dipakai link proyek besar |

Kenapa bukan gcc biasa: `ld` dari binutils 2.47 crash (`exit 5` =
`0xc0000005`) saat me-link 250+ rlib (RAM mesin mepet), dan `dlltool`-nya
menghasilkan simbol `_head_*` yang tidak dikenal `rust-lld`. Kombinasi
`rust-lld` + `llvm-dlltool` menyelesaikan keduanya.

Build: `bash scripts/build.sh` (otomatis menyiapkan `PATH` & config linker).

## Menjalankan

```bash
# 1. build frontend (sekali / setiap ubah UI)
cd frontend && npm install && npm run build

# 2. jalankan backend + UI di satu port
bash scripts/run.sh
# buka http://127.0.0.1:8787
```

Backend menyajikan `frontend/dist` sekaligus API di `/api`.

Mode pengembangan UI (hot reload):

```bash
cd frontend && npm run dev      # http://127.0.0.1:5173, proxy /api ke 8787
bash scripts/run.sh             # backend saja
```

## Alur login COROS

1. `POST /api/auth/login/start`
   - registrasi client dinamis ke `{issuer}/connect/register`
   - buat CLI login session: `POST {issuer}/api/v1/cli/login-sessions`
   - bangun URL authorize dengan PKCE S256 + `resource={issuer}/mcp`
   - kembalikan `login_url` untuk dibuka pengguna
2. Pengguna login di browser COROS.
3. `POST /api/auth/login/poll` → `POST {issuer}/api/v1/cli/login-sessions/{id}/claim`
   (header `X-Poll-Token`) sampai `status=authorized` → dapat `loginTicket`
4. Tambahkan `login_ticket` ke authorize URL → COROS redirect ke
   `redirect_uri?code=...&state=...` → tukar code di `{issuer}/oauth2/token` (PKCE verifier).
5. Token disimpan di `%USERPROFILE%\.coros-dash\token.json`; refresh otomatis
   (access 30 hari, refresh 180 hari).

Gateway `mcp.coros.com` di-resolve lewat `/.well-known/openid-configuration` ke cluster
regional (`mcpcn` / `mcpeu` / `mcpus`). Issuer hasil resolve dipakai untuk authorize, token,
dan URL MCP.

## Fitur UI

| Menu | Isi |
|---|---|
| **Ringkasan** | KPI kesiapan (VO2max, recovery, HRV, RHR, volume 7 hari, perubahan volume), grafik volume mingguan (klik batang = filter sesi minggu itu), daftar aktivitas terbaru → klik = detail + lap dari COROS |
| **Data Lari** | Filter Semua lari / Lari jalan / Trail / Treadmill / Semua; rentang 30–365 hari; kartu ringkasan; grafik volume; tabel bisa di-sort & dicari |
| **Tren** | **Harian / Mingguan / Bulanan / Tahunan** × metrik (jarak, durasi, pace, HR, sesi, elevasi); delta antar periode; tabel per periode |
| **Kesehatan** | Kualitas tidur (deep/light/REM + skor), HRV vs baseline & rentang normal, resting HR, training load short/long, stress harian, prediksi waktu lomba |
| **Menu Latihan** | Pilih goal (VO2max / Trail race / Ambang / Aerobik) → program mingguan dari data nyata Anda (pace ambang, volume, recovery, porsi trail) |
| **Rute & Race** | Upload GPX (drag & drop), profil elevasi, split per km + grade, pendakian utama, strategi pacing per km sesuai grade, nutrisi & aturan race |
| **Koneksi** | Status OAuth, login/logout, sync 30–365 hari, daftar 34 tool MCP |

## Endpoint API

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/health` | status service |
| GET | `/api/auth/status` | terhubung/scope/expiry/issuer |
| POST | `/api/auth/login/start` | mulai login, dapat `login_url` |
| POST | `/api/auth/login/poll` | cek status login (dipanggil berulang) |
| POST | `/api/auth/logout` | hapus token lokal |
| GET | `/api/tools` | katalog tool MCP (discovery) |
| GET | `/api/activities?start=&end=&limit=` | `querySportRecords` + parse |
| GET | `/api/activities/detail?label_id=&sport_type=` | detail + laps |
| GET | `/api/daily` | `queryDailyHealthData` (mentah) |
| POST | `/api/sync` | tarik N hari terakhir ke cache lokal |
| GET | `/api/summary?days=` | agregat: total lari, km, durasi, pace, bucket mingguan |
| GET | `/api/stored` | isi cache lokal |
| POST | `/api/sync/elevation` | lengkapi elevasi per sesi (`getActivityDetail`), ada penanda `elev_checked` |
| POST | `/api/schedule` | `{date:"yyyyMMdd", course}` → `createScheduledWorkout` |
| GET | `/api/schedule/list` | jadwal COROS (`queryTrainingSchedule`) |
| GET | `/api/runs?kind=&days=` | filter lari (road/trail/indoor/all) + ringkasan + weekly |
| GET | `/api/trends?granularity=&kind=&periods=` | bucket hari/minggu/bulan/tahun |
| GET | `/api/wellness` | tidur, HRV, RHR, stress, load, VO2max, recovery (8 tool MCP) |
| GET | `/api/recommendations?goal=` | program latihan dari data (vo2max/trail/threshold/aerobic) |
| GET | `/api/source` | pilihan sumber aktif + jumlah per sumber |
| POST | `/api/source` | `{source:"coros"\|"strava"\|"both"}` |
| GET | `/api/strava/status` | terkonfigurasi/terhubung/atlet/redirect |
| POST | `/api/strava/config` | `{client_id, client_secret}` (disimpan di `~/.coros-dash/strava_app.json`) |
| GET | `/api/strava/auth/url` | URL otorisasi Strava (state OAuth dibuat baru) |
| GET | `/api/strava/callback` | callback OAuth Strava, menukar `code` menjadi token |
| POST | `/api/strava/logout` | hapus token Strava lokal |
| POST | `/api/strava/sync` | `{days}` tarik aktivitas Strava ke cache (`source="strava"`) |
| POST | `/api/route/analyse` | `{points: [[lat,lon,ele,time]], target_sec?, target_pace?}` (atau `gpx` mentah) → analisis rute + strategi race. Body limit 32 MB, browser mengirim maks 15.000 titik |

## Konfigurasi (env)

| Variabel | Default |
|---|---|
| `COROS_ISSUER` | `https://mcp.coros.com` (gateway) |
| `COROS_REDIRECT_URI` | `http://127.0.0.1:43123/callback` |
| `PORT` | `8787` |
| `BIND_ADDR` | `127.0.0.1` (pakai `0.0.0.0` di container) |
| `DATA_DIR` | `%USERPROFILE%\.coros-dash` (token + cache); di container `/data` |
| `API_TOKEN` | kosong. Bila diisi, semua `/api` wajib `Authorization: Bearer <token>` |
| `STRAVA_REDIRECT_URI` | `http://127.0.0.1:<PORT>/api/strava/callback` |
| `FRONTEND_DIR` | `../frontend/dist` |
| `RUST_LOG` | `info,coros_dash=debug` |

## Sumber data: COROS dan Strava

Semua halaman mengikuti satu pilihan di menu **Koneksi > Sumber data**:

- **COROS** (default): hanya aktivitas dari cache COROS.
- **Strava**: hanya aktivitas hasil sinkron Strava.
- **Keduanya**: digabung; sesi dengan tanggal dan jarak sama hanya dihitung sekali
  (versi COROS yang dipakai, karena membawa data elevasi dan detail lap).

### Menyiapkan Strava (sekali saja)

1. Buka https://www.strava.com/settings/api, buat aplikasi.
2. Isi **Authorization Callback Domain** dengan `127.0.0.1` (lokal) atau domain backend Anda.
3. Salin **Client ID** dan **Client Secret** ke menu Koneksi > Strava, klik Simpan kredensial.
4. Klik **Hubungkan Strava**, setujui izin `activity:read_all`.
5. Kembali ke dashboard, klik **Sinkron Strava**.

Scope yang dipakai: `read,activity:read_all` (hanya baca). Token disimpan di
`~/.coros-dash/strava_token.json` dan diperbarui otomatis sebelum kedaluwarsa.

Catatan: Strava resmi menyediakan MCP sendiri (`https://mcp.strava.com/mcp`), tetapi hanya
untuk pelanggan Strava berbayar dan ditujukan untuk asisten seperti Claude/Gemini. Dashboard ini
memakai Strava API v3 dengan aplikasi milik Anda sendiri (satu atlet, read-only).

## Deploy ke internet

Backend JS di Cloudflare Worker: panduan lengkap ada di [worker/README.md](worker/README.md).
Cara lama (Docker/Fly/Render untuk backend Rust) ada di [deploy/README.md](deploy/README.md). Ringkasnya: image Docker di `backend/Dockerfile`,
butuh volume `/data` dan `API_TOKEN`, lalu UI di GitHub Pages diarahkan ke alamat backend itu
lewat menu Koneksi.

## Catatan

- Token tidak pernah dikirim ke pihak lain selain COROS; password COROS tidak disimpan.
- Tool COROS mengembalikan teks terformat; `api.rs` mem-parse baris
  `N. Sport(<kode>) — <tanggal>` + `Duration/Distance/Average Pace/Average Heart Rate/Calories`.
  Kalau format COROS berubah, parser perlu disesuaikan (lihat `parse_records`).
- `labelId` hanya dipakai untuk membuka detail; bila tidak ada, tombol detail dinonaktifkan.
