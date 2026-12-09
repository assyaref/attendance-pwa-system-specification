# ATTENDANCE PRO — Multi-Project Face Verification & GPS Geofencing Attendance PWA

Sistem absensi produksi untuk **50 karyawan** pada **beberapa lokasi proyek**, dengan **verifikasi wajah 1:1**,
**GPS geofencing per lokasi kerja**, **jam kerja fleksibel**, RBAC 4 peran, audit trail, dan PWA installable.

* Frontend: React + TypeScript + Vite + Tailwind (komponen bergaya shadcn/ui)
* Backend: **Google Apps Script Web App** (`backend/Code.gs`)
* Database: **Google Spreadsheet** (15 tab) · Storage: **Google Drive** (7 folder terstruktur)
* Timezone: `Asia/Jakarta`

---

## 1. Arsitektur

```
PWA (React/Vite, Service Worker)              Google Apps Script (Web App /exec)
├─ Employee Portal                            ├─ doPost RPC { action, payload, token, apiKey }
│  ├─ Dashboard absensi + digital clock       ├─ LockService + timestamp server
│  ├─ Check-in/out wizard:                    ├─ RBAC 4 peran + scope proyek
│  │   project → GPS → face → liveness → send ├─ Geofence Haversine + validasi akurasi + risk score
│  ├─ Face enrollment (128-d embedding)       ├─ 1:1 matching SERVER-SIDE (template di-unseal di vault)
│  └─ Izin / koreksi / riwayat                └─ AUDIT_LOG untuk semua aksi
└─ Management Portal
   ├─ Dashboard, 8 KPI, grafik, live monitoring (polling 15s)
   ├─ Project & Project Locations CRUD
   ├─ Employee & Employee Assignment CRUD
   ├─ Attendance log + approval (izin, koreksi, manual)
   ├─ Working Policy (global/project/dept/employee)
   ├─ 10 laporan + export CSV / Excel / PDF
   └─ System settings, Audit trail, Deployment guide
```

Dua mode backend (dipilih dari **Management › System Configuration**):

| Mode | Keterangan |
|------|------------|
| `GAS` | Semua request dikirim ke Web App Apps Script (Sheets + Drive). Dipakai bila `backend.web_app_url` sudah diisi. |
| `LOCAL` | **Engine transaksional lokal** (`src/lib/engine.ts`) dengan logika bisnis identik (RBAC, geofence, 1:1 matching server-side di engine, policy engine, audit, LockService-equivalent, rate limit), persist di localStorage. Dipakai agar seluruh fitur dapat diuji end-to-end **tanpa** deployment backend. Tidak ada respons sukses palsu untuk fitur yang belum diimplementasikan. |

## 2. Menjalankan frontend

```bash
npm install
npm run dev      # http://localhost:5173  (localhost = secure context: kamera + GPS + WebCrypto aktif)
npm run build    # output dist/
```

### Akun demo (seed awal 50 karyawan)

| Username | Password | Peran |
|---|---|---|
| `admin` | `Admin#2026` | SUPER_ADMIN |
| `hr.maya` | `Hr#2026` | HR / MANAGEMENT |
| `pm.bayu` | `Pm#2026` | PROJECT_MANAGER |
| `emp.andi` | `Emp#2026` | EMPLOYEE |
| `emp.emp0001` … | `Pro@2026` | EMPLOYEE (wajib ganti password di login pertama) |

## 3. Deployment backend (ringkas)

1. Buat Spreadsheet → salin **Spreadsheet ID**.
2. Buat folder Drive `ATTENDANCE_PRO` (+ subfolder) → salin **Folder ID**.
3. Buka Spreadsheet → *Extensions → Apps Script* → salin `backend/Code.gs`.
4. *Project Settings → Script Properties*: `SPREADSHEET_ID`, `DRIVE_FOLDER_ID`, `API_KEY`, `BIOMETRIC_SECRET` (32 byte acak), `SESSION_TTL_HOURS`.
5. Jalankan fungsi `setup()` (idempotent: membuat semua tab + header + subfolder Drive).
6. *Deploy → New deployment → Web app*: Execute as **Me**, Who has access **Anyone** → salin URL `/exec`.
7. Di aplikasi: **Management › System Configuration** → isi URL/API key/Spreadsheet ID/Folder ID → *Simpan & aktifkan backend* → *Test koneksi*.

Dokumentasi lengkap (skema tiap tab, struktur Drive, kontrak 40+ action API, catatan keamanan & kuota)
juga tersedia **di dalam aplikasi**: Management › Deployment. Detail tambahan: `backend/DEPLOYMENT.md`.

## 4. Model keamanan (apa yang benar-benar diterapkan)

* Password: PBKDF2-SHA256 60k iterasi + salt unik (frontend) / iterated-SHA256 10k (Apps Script), `must_change_password` untuk akun awal, lockout + rate limit.
* Sesi: token acak 32 byte, TTL 8 jam, invalidasi saat logout.
* RBAC: `SUPER_ADMIN`, `HR`, `PROJECT_MANAGER` (terbatas pada proyek yang menjadi tanggung jawabnya), `EMPLOYEE` — divalidasi di backend untuk **setiap** action.
* Absensi: `attendance_id` unik, LockService/lock transaksi, anti-duplikat check-in & check-out, timestamp server, penolakan offline.
* Wajah: embedding 128-d (ResNet) dihasilkan di browser, **pencocokan 1:1 dilakukan di backend** terhadap template yang di-unseal dari vault; ambang similarity dimiliki server (0.70 default, override per karyawan); nonce liveness sekali pakai (anti-replay); skor marginal → `PENDING_REVIEW`.
* Template biometrik: disegel (AES-256-GCM pada engine lokal, hash-based stream cipher + HMAC pada Apps Script) dan disimpan di folder Drive privat; spreadsheet hanya menyimpan referensi + checksum.
* GPS: Haversine, batas akurasi per lokasi, risk score (fix beku, koordinat ter-snap, kecepatan mustahil, akurasi tidak realistis, koordinat manual) → ditolak atau diteruskan sebagai pengajuan manual.
* UU No. 27/2022: consent eksplisit sebelum enrolment, tujuan terbatas, retensi & pencabutan template (workflow penghapusan), absensi manual sebagai alternatif non-biometrik.

### Batasan yang dinyatakan secara eksplisit (tidak dibungkus-bungkus)

* GPS/HTTPS **tidak dapat menjamin** deteksi fake-GPS; sistem menghitung risk score + audit, dan untuk assurance tinggi perlu MDM/enterprise policy.
* Anti-spoofing pasif bersifat heuristik; untuk tier tertinggi gunakan model anti-spoofing khusus di sisi server.
* Monitoring bersifat **polling** (15 detik), bukan real-time push (Apps Script tidak menyediakan websocket).
* Absensi **dilarang offline** — service worker hanya menyediakan offline shell, tidak pernah mengesahkan absensi.

## 5. Struktur kode

```
src/
  api/{index,gas}.ts            adapter backend (GAS RPC / engine lokal)
  lib/
    types.ts                    model domain + kontrak ApiAdapter + skema sheet
    engine.ts                   engine transaksional (auth, RBAC, geofence, face, policy, laporan)
    store.ts                    persistence + seed 50 karyawan/4 proyek/10 lokasi/riwayat
    policy.ts                   flexible working hours engine
    geo.ts                      Haversine, validasi geofence, analisis anomali lokasi
    face.ts                     loader face-api, embedding 128-d, liveness engine
    crypto.ts                   PBKDF2, AES-256-GCM envelope, seal/open bukti
    export.ts                   CSV / Excel / PDF
  components/{ui,charts}.tsx    UI kit (shadcn-style) + chart SVG tanpa dependensi
  components/FaceCapture.tsx    kamera + liveness + pengambilan embedding
  pages/employee/*              portal karyawan
  pages/management/*            portal management
backend/Code.gs                 backend Apps Script produksi
public/{sw.js,manifest.webmanifest,offline.html,icons/}
```
