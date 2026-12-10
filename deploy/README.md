> **ARSIP.** Berkas ini menjelaskan deploy backend **Rust** lama (Docker/Fly/Render).
> Produksi sekarang memakai Cloudflare Worker + D1 di `worker/`, lihat
> [../worker/README.md](../worker/README.md) dan README utama.

# Menaruh backend di internet (agar dashboard bisa dibuka dari mana saja)

GitHub Pages hanya menyajikan berkas statis, jadi situs `https://fajarnurm.github.io/runninglab/`
tidak punya backend sendiri. Halaman HTTPS juga diblokir Chrome saat memanggil `127.0.0.1`
(Local Network Access). Solusinya: jalankan backend Rust di host yang memberi HTTPS, lalu
arahkan UI ke alamat itu.

## Ringkasan yang perlu disiapkan

| Hal | Keterangan |
| --- | --- |
| Image | `backend/Dockerfile` (build frontend + backend, jalankan satu proses) |
| Port | `8080` (dipatok lewat `PORT`) |
| Alamat bind | `BIND_ADDR=0.0.0.0` di container (default lokal `127.0.0.1`) |
| Penyimpanan | volume tetap di `/data` (`DATA_DIR`) untuk token COROS/Strava dan cache |
| Rahasia | `API_TOKEN` wajib diisi bila backend publik |
| Redirect Strava | `https://<domain-anda>/api/strava/callback` |
| Redirect COROS | `https://<domain-anda>/callback` (sesuaikan dengan pendaftaran aplikasi COROS) |

## Langkah dengan Render

1. Repo sudah ada di GitHub (`fajarnurm/runninglab`), berisi `deploy/render.yaml`.
2. Render > **New** > **Blueprint** > pilih repo tersebut.
3. Isi env `API_TOKEN` dengan kata sandi panjang buatan Anda.
4. Setelah domain jadi (mis. `runninglab-api.onrender.com`), isi
   `STRAVA_REDIRECT_URI=https://runninglab-api.onrender.com/api/strava/callback`.
5. Di Strava > Settings > My API Application, isi **Authorization Callback Domain** dengan
   domain backend Anda (tanpa `https://`).
6. Buka `https://fajarnurm.github.io/runninglab/`, menu **Koneksi**:
   - Alamat backend: `https://runninglab-api.onrender.com`
   - Token backend: sama dengan `API_TOKEN`
   - Simpan dan muat ulang.

## Langkah dengan Fly.io

```bash
fly launch --no-deploy --name runninglab-api --dockerfile backend/Dockerfile
fly volumes create runninglab_data --size 1 --region sin
fly secrets set API_TOKEN=<rahasia> \
  STRAVA_REDIRECT_URI=https://runninglab-api.fly.dev/api/strava/callback
fly deploy
```

## Mencoba image secara lokal

```bash
docker build -f backend/Dockerfile -t runninglab .
docker run --rm -p 8080:8080 \
  -e API_TOKEN=coba123 \
  -v runninglab-data:/data \
  runninglab
# buka http://127.0.0.1:8080 lalu isi token coba123 di menu Koneksi
```

## Hal yang wajib dijaga

- Backend memegang token COROS dan Strava. Tanpa `API_TOKEN`, siapa pun yang tahu alamatnya
  bisa membaca data Anda. Jangan pernah menaruh URL backend publik tanpa token di tempat umum.
- Volume `/data` bersifat rahasia. Jangan di-commit, jangan di-upload ke repo.
- OAuth COROS memakai alur CLI dengan callback lokal; bila backend dipindah ke server, daftarkan
  redirect URI server tersebut di aplikasi COROS Anda, atau tetap sinkron dari laptop dan
  biarkan server hanya membaca cache (belum diotomatiskan).
