# Fajar's Running Lab

Dashboard latihan lari untuk diri sendiri dan club **Pelarian Funtake**.

- **Aplikasi**: Cloudflare Pages
- **API**: Cloudflare Worker (alamat diatur di `worker/wrangler.toml`)
- **Database**: Cloudflare D1 (`runninglab`)
- **Sumber data**: COROS (MCP resmi) dan Strava (API v3), masing-masing akun login sendiri

Setiap pengunjung memakai akun COROS atau Strava miliknya sendiri. Token akses disimpan per akun
di D1, password tidak pernah menyentuh server. Tidak ada proses yang perlu dijalankan di laptop.

## Arsitektur

```
coros-dash/
├── worker/                 Backend aktif: Cloudflare Worker (TypeScript) + D1
│   ├── src/index.ts        router HTTP, auth, sync, agregasi
│   ├── src/coros.ts        OAuth COROS: dynamic client registration, PKCE, sesi login CLI
│   ├── src/mcp.ts          klien MCP (JSON-RPC 2.0, streamable HTTP)
│   ├── src/strava.ts       OAuth Strava + API v3 (aktivitas, streams untuk peta)
│   ├── src/store.ts        query D1: sesi, token, aktivitas, preferensi
│   ├── src/club.ts         agregasi papan skor mingguan
│   ├── src/club-store.ts   keanggotaan club (opt-in)
│   ├── src/health.ts       parser data kesehatan COROS
│   ├── src/plan.ts         rekomendasi menu latihan
│   ├── src/route.ts        analisis rute + strategi race
│   ├── src/parsers.ts      parser keluaran teks tool COROS
│   └── schema.sql          skema D1
├── frontend/               React + Vite + Recharts (+ Leaflet untuk peta)
├── backend/                Backend Rust lama, arsip (tidak dipakai produksi)
└── deploy/                 Catatan deploy lama (Docker/Fly/Render untuk Rust)
```

Frontend statis dan API berjalan terpisah: UI di Cloudflare Pages memanggil Worker lewat HTTPS.
Alamat API ditanam saat build (`VITE_API_BASE`) dan masih bisa diubah dari menu
**Koneksi > Pengaturan lanjutan**.

## Fitur

| Menu | Isi |
|---|---|
| **Ringkasan** | KPI kesiapan dan aktivitas terbaru |
| **Data Lari** | Filter lari/trail/treadmill, rentang hari, tabel sortable; klik baris → detail + **peta jalur GPS** |
| **Tren** | Harian / mingguan / bulanan / tahunan untuk jarak, durasi, pace, HR, sesi, elevasi |
| **Kesehatan** | Tidur, HRV, RHR, stress, beban latihan, VO2max, recovery |
| **Menu Latihan** | Program mingguan dari data nyata (VO2max / trail / ambang / aerobik) |
| **Rute dan Race** | Analisis GPX: profil elevasi, split per km, grade, strategi pacing, nutrisi |
| **Leaderboard** | Papan skor club: Rank, Athlete, Distance, Runs, Longest, Avg Pace, Elev Gain. Periode mingguan 4 minggu terakhir, semua kolom bisa di-sort |
| **Recap** | Membuat PNG dan Reel MP4 vertikal dari file aktivitas FIT atau GPX |
| **Koneksi** | Login COROS/Strava, sync, panduan masuk, pengaturan lanjutan |

### Recap gambar dan Reel

1. Buka **Recap**, lalu pilih file FIT, GPX, atau ZIP yang berisi file aktivitas COROS atau Strava. File FIT dan GPX di dalam folder ZIP juga dibaca. Setiap file mewakili satu aktivitas.
2. Pilih tahun recap. Aktivitas bertanggal di luar tahun tersebut dikecualikan. File tanpa tanggal tetap dihitung dan ditandai pada ringkasan.
3. Isi nama, label, teks bawah, serta foto profil. Latar dapat memakai foto atau video. Video latar diputar tanpa audio dan diulang bila lebih pendek dari Reel.
4. Putar atau geser waktu pratinjau. Tombol **Ke pulse** menampilkan momen pulse untuk diunduh sebagai PNG. PNG juga dapat diambil dari frame lain.
5. Pilih **Unduh paket PNG + MP4** untuk cover pulse dan video senyap. Jika **Sertakan suara** diaktifkan, paket juga berisi video bersuara. Ekspor PNG atau MP4 sendiri tetap tersedia. Jika suara diaktifkan tanpa file audio, ekspor memakai bunyi pulse. File audio opsional disejajarkan dengan energi bass terbesar pada delapan detik terakhir dari maksimal 30 detik pertama.

Pada **Tampilan recap**, pilih **Circle** atau **Flight & Globe**. Flight & Globe menerbangkan kamera melewati rute kronologis, berhenti pada race yang ditandai, lalu menggerakkan setiap rute ke posisinya pada globe. Rute yang sudah dilewati tetap terlihat hingga globe terbentuk. Tandai race dan olahraga pada daftar aktivitas. Nama, tanggal, jarak, dan waktu race berasal dari file atau isian pengguna. Bentuk aktivitas indoor tanpa GPS bersifat ilustratif. Durasi otomatis dan rentang pilihan menyesuaikan jumlah aktivitas serta waktu baca race. Pilih **Atur sendiri** untuk mengubah durasi. Palet menyediakan preset dan pemilih warna untuk tiap olahraga, garis lain, serta dua warna latar.

Ekspor video menggunakan 1080 × 1920, 30 fps, selama 30 detik. Browser perlu mendukung WebCodecs H.264 dan, untuk suara, AAC. Chrome atau Edge terbaru dapat dicoba jika encoder tidak tersedia. Ekspor berlangsung di perangkat dan dapat memerlukan waktu serta memori besar. File aktivitas, ZIP, dan media diproses di browser dan tidak dikirim ke Worker. Hanya entri FIT dan GPX yang dibaca dari ZIP. Setelah ekspor video atau paket selesai, gagal, atau dibatalkan, data sesi dibersihkan dari aplikasi dan URL media dilepas. File asli dan hasil unduhan di perangkat tetap utuh.

Rute dipisahkan menurut segmen GPX atau jeda GPS FIT. Pada FIT, titik sensor tanpa koordinat dilewati, dan rute diputus jika jarak antartitik melebihi 200 m atau jeda waktu melebihi 30 detik. Rute dinormalisasi dan disederhanakan untuk tampilan. Aktivitas tanpa GPS tetap masuk hitungan. FIT memakai jarak, timer, dan elevasi sesi yang tercatat. GPX memakai jarak antartitik, selisih waktu titik, dan jumlah kenaikan elevasi. Nilai yang tidak tersedia tidak diestimasi dan total ditandai sebagai parsial pada formulir.

Untuk menjalankan pengujian perhitungan dan pembacaan FIT, gunakan Node.js 22.6 atau lebih baru dan jalankan `npm test` di folder `frontend`.

### Peta jalur GPS

Detail aktivitas menampilkan peta OpenStreetMap dengan garis rute dan penanda start/finish.

Data koordinat hanya tersedia dari Strava (`/activities/{id}/streams`), karena MCP COROS tidak
menyediakan tool untuk membaca jalur. Untuk aktivitas COROS, sistem mencari padanan Strava pada
tanggal yang sama dengan jarak berdekatan; bila ketemu, jalur Strava dipakai dan diberi keterangan
di UI. Bila tidak ada, muncul pesan bahwa jalur belum tersedia.

### Leaderboard club

Papan skor dihitung dari aktivitas anggota yang **mendaftar sendiri** (opt-in), bukan dari klub
Strava. Alurnya: login → sinkron → isi nama tampilan → Gabung club.

Karena itu leaderboard tidak bergantung pada Strava Clubs. Endpoint Strava untuk membaca aktivitas
klub (`/clubs/{id}/activities`) memang sudah dihapus Strava sejak 1 September 2026.

## Endpoint API

Semua di bawah `<alamat-api-anda>`.

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/health` | status layanan + daftar fitur yang didukung |
| GET | `/api/config` | apakah kredensial Strava sudah dipasang |
| GET | `/api/auth/status` | status sesi dan provider yang terhubung |
| POST | `/api/auth/login/start` | mulai login COROS (`login_url`, `state`, `session_token`) |
| POST | `/api/auth/login/poll` | selesaikan login COROS |
| POST | `/api/auth/logout` | `{provider}` |
| GET | `/api/strava/status` | terkonfigurasi/terhubung/atlet |
| GET | `/api/strava/login` | redirect ke otorisasi Strava |
| GET | `/api/strava/callback` | tukar `code` jadi token, kembali ke frontend |
| POST | `/api/sync` | tarik aktivitas COROS (`{days}`) |
| POST | `/api/strava/sync` | tarik aktivitas Strava (`{days}`) |
| GET/POST | `/api/source` | pilihan sumber: `coros`, `strava`, `both` |
| GET | `/api/stored` | cache aktivitas menurut sumber aktif |
| GET | `/api/summary` | agregat N hari |
| GET | `/api/runs` | ringkasan + baris lari |
| GET | `/api/trends` | bucket harian/mingguan/bulanan/tahunan |
| GET | `/api/wellness` | tidur, HRV, RHR, stress, load, fitness, recovery |
| GET | `/api/recommendations` | menu latihan (`?goal=`) |
| GET | `/api/activity/track` | jalur GPS satu aktivitas (`label_id`, `source`) |
| POST | `/api/route/analyse` | analisis rute + strategi race |
| GET | `/api/tools` | katalog tool MCP COROS |
| GET | `/api/club/me` | status keanggotaan club |
| POST | `/api/club/join` | `{display_name}` |
| POST | `/api/club/leave` | keluar club |
| GET | `/api/club/leaderboard` | `?week=0..-3` atau `?week=month` |

## Konfigurasi Worker

Variabel (`worker/wrangler.toml`):

| Variabel | Nilai |
|---|---|
| `MCP_URL` | `https://mcp.coros.com/mcp` |
| `COROS_ISSUER` | `https://mcp.coros.com` |
| `MCP_SCOPE` | `openid offline_access mcp.tools` |
| `FRONTEND_URL` | alamat Cloudflare Pages Anda |
| `APP_BASE_URL` | alamat Worker Anda |

Rahasia (lewat `wrangler secret put`):

| Secret | Keterangan |
|---|---|
| `STRAVA_CLIENT_ID` | Client ID aplikasi Strava |
| `STRAVA_CLIENT_SECRET` | Client Secret aplikasi Strava |
| `CLUB_INVITE_CODE` | opsional. Bila diisi, `/api/strava/login` menolak tanpa `?invite=<kode>` |
| `STRAVA_ALLOWED_ATHLETES` | opsional. Daftar athlete ID Strava yang boleh terhubung, dipisah koma |

Selama dua secret itu belum diisi, `GET /api/config` mengembalikan `strava_configured: false`,
bagian Strava **disembunyikan** dari menu Koneksi, dan `/api/strava/login` menjawab 503 dengan
halaman penjelasan. Deployment publik saat ini berjalan tanpa kredensial Strava: hanya login
COROS yang aktif.

Bila nanti Strava ingin dinyalakan di alamat publik, pasang dua pengaman tambahan supaya
kredensial Anda tidak bisa dipakai orang luar:

```bash
npx wrangler secret put CLUB_INVITE_CODE          # kode undangan, mis. 4 kata acak
npx wrangler secret put STRAVA_ALLOWED_ATHLETES   # mis. 164787347,123456789
```

`CLUB_INVITE_CODE` memblokir pendaftaran OAuth tanpa kode, dan `STRAVA_ALLOWED_ATHLETES` menolak
akun Strava di luar daftar sebelum tokennya disimpan. Untuk pemakaian pribadi, jalankan versi
lokal (`wrangler dev`) dengan secret Anda sendiri.

## Menyiapkan Strava (sekali, oleh pemilik aplikasi)

1. Buka https://www.strava.com/settings/api
2. Isi **Authorization Callback Domain** dengan domain Worker Anda (tanpa `https://`)
3. Naikkan kapasitas atlet dari 1 menjadi 10 di halaman yang sama
4. Salin **Client ID** dan **Client Secret**, lalu:

```bash
cd worker
npx wrangler secret put STRAVA_CLIENT_ID
npx wrangler secret put STRAVA_CLIENT_SECRET
```

Anggota club tidak perlu membuat aplikasi apa pun. Mereka hanya klik **Masuk dengan Strava** dan
menyetujui izin `read,activity:read_all`.

## Menjalankan lokal

```bash
cd worker
npm install
npx wrangler d1 execute runninglab --local --file=schema.sql
npx wrangler dev --local --port 8788
```

```bash
cd frontend
npm install
VITE_API_BASE=http://127.0.0.1:8788 npm run dev
```

## Deploy

```bash
cd worker
npx wrangler deploy
```

```bash
cd frontend
MSYS_NO_PATHCONV=1 VITE_API_BASE="https://<alamat-api-anda>" npm run build
npx wrangler pages deploy dist --project-name runninglab --branch main
```

## antislop

Project ini memakai rulebook antislop (`npx antislop-ai`, versi 4.1.0) untuk kerja UI dan teks:

- Skill terpasang di `.pi/skills`, `.claude/skills`, `.codex/skills`
- Pointer di `AGENTS.md` dan `CLAUDE.md`
- Update rulenya: `npx antislop-ai --update`

Konsekuensi yang diterapkan: tanpa emoji dekoratif, tanpa karakter em dash pada teks aplikasi,
permukaan datar (tanpa gradient dekoratif), target sentuh 44px di mobile.
Latar hasil ekspor Recap memakai gradasi sesuai desain Reel yang diminta.

## Catatan

- Token COROS/Strava disimpan per akun di D1 dan diperbarui otomatis sebelum kedaluwarsa.
- MCP COROS mengembalikan teks terformat; `worker/src/parsers.ts` mem-parse baris
  `N. Sport(<kode>) — <tanggal>` beserta `Duration/Distance/Average Pace/Average Heart Rate/Calories`.
- `backend/` (Rust) tidak dipakai produksi. Isinya disimpan sebagai referensi historis.

## Route Flight

Template Route Flight tersedia di halaman Recap untuk mode rangkuman dan Share.
Kamera mengikuti lintasan 3D, berhenti pada maksimal empat sorotan, lalu rute
berkumpul menjadi bola. Sorotan mencakup aktivitas GPS terpanjang yang memiliki
jarak tercatat dan race yang ditandai. Aktivitas tanpa GPS tetap masuk statistik.
Warna, latar, durasi 25�60 detik, dan ekspor mengikuti pengaturan Recap.

Referensi animasi [frupsie/recapnimation_runs](https://github.com/frupsie/recapnimation_runs)
menggunakan lisensi MIT. Lihat `THIRD_PARTY_NOTICES.md` untuk atribusi.
