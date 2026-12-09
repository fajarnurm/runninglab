# Handoff, Fajar's Running Lab (update 2026-12-09 15:55)

## Tiga perbaikan yang diminta
1. **Bedah rute gagal ("failed to fetch")**: penyebabnya file GPX asli > 2 MB ditolak axum
   (`413 length limit exceeded`, terlihat dari curl). Perbaikan:
   - `DefaultBodyLimit` endpoint rute dinaikkan ke 32 MB
   - browser mem-parse GPX sendiri dan mengirim titik ringkas `[[lat,lon,ele,time]]`, maks 15.000 titik
   - hasil uji: file 3,6 MB / 40.000 titik -> 13.334 titik terkirim -> 200 OK, grafik dan split tampil
2. **Filter grafik**: granularitas tren kini Harian, Mingguan, Bulanan, Tahunan (backend `granularity=day`)
3. **Label**: "Lari jalan" menjadi "Lari" (KIND_LABEL, SPORT_LABEL 100, segmented di Data Lari dan Tren)

## antislop
- Terpasang v4.1.0 di `.pi/skills`, `.claude/skills`, `.codex/skills` + pointer `AGENTS.md`, `CLAUDE.md`
- Mode sesi: during (dipilih pengguna)
- Pembersihan yang sudah dilakukan: emoji dekoratif dihapus (nav, target sesi, dropzone, error),
  em dash dihapus dari teks aplikasi (backend plan.rs dan UI), gradient latar dan kartu diganti
  permukaan datar, stripe kiri di kartu sesi dihapus, target sentuh 44px di mobile
- Audit DOM: 0 emoji, 0 em dash pada teks yang dirender, mobile 390px tanpa overflow horizontal

## Status verifikasi
- `/api/trends?granularity=day` mengembalikan bucket per tanggal
- `/api/route/analyse` dengan payload titik 1,33 MB -> 200
- Browser: Rute dan Race memproses big.gpx (13.334 titik), 13 kartu, 1 grafik, 14 baris tabel
- Browser: Tren punya tombol Harian, Data Lari punya tombol Lari, Ringkasan 8 kartu + 1 grafik, 0 NaN

## Catatan
- Workout uji 2027-01-23 masih ada di kalender COROS, hapus lewat app
- Elevasi 178 dari 361 sesi (sisanya Strength/indoor tanpa data elevasi, ditandai `elev_checked`)
