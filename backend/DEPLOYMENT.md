# ATTENDANCE PRO — Google Apps Script / Spreadsheet / Drive Deployment Guide

Dokumen ini melengkapi halaman **Management › Deployment** di aplikasi.

## A. Prasyarat

| Item | Nilai | Catatan |
|---|---|---|
| Google Workspace / Gmail | 1 akun admin | Akun yang men-deploy Web App menjadi pemilik data |
| Spreadsheet | 1 file | Database 15 tab |
| Drive folder | `ATTENDANCE_PRO` | Root 7 subfolder |
| Apps Script | 1 proyek terikat spreadsheet | `Code.gs` |
| Domain frontend | HTTPS wajib | Geolocation, kamera, dan WebCrypto hanya aktif pada secure context |

## B. Konfigurasi Script Properties

| Key | Contoh | Wajib |
|---|---|---|
| `SPREADSHEET_ID` | `1AbC…xyz` (ambil dari URL spreadsheet) | ✅ |
| `DRIVE_FOLDER_ID` | `1XyZ…abc` (folder `ATTENDANCE_PRO`) | ✅ |
| `API_KEY` | 32 byte acak — diverifikasi di setiap request | ✅ |
| `BIOMETRIC_SECRET` | 32 byte acak — kunci seal/unseal template | ✅ |
| `SESSION_TTL_HOURS` | `8` | opsional (default 8) |

> Rotasi `BIOMETRIC_SECRET` membuat template lama tidak dapat di-unseal → karyawan perlu enrolment ulang.
> Untuk rotasi aman, gunakan Cloud KMS/Tink dan simpan versi kunci pada envelope (kolom `v`).

## C. Endpoint

```
POST  https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec
Content-Type: text/plain;charset=utf-8     (menghindari CORS preflight)
Body: { "action": "...", "payload": {...}, "token": "<session>", "apiKey": "<API_KEY>" }
Res : { "ok": true,  "data": ... }  |  { "ok": false, "error": "..." }
GET   …/exec        → health check { service, version, time, tz }
```

### Daftar action

Auth: `login`, `logout`, `me`, `bootstrap`, `changePassword`
Master: `listProjects`, `saveProject`, `deleteProject`, `listLocations`, `saveLocation`, `deleteLocation`,
`listEmployees`, `saveEmployee`, `deleteEmployee`, `listAssignments`, `saveAssignment`, `endAssignment`,
`savePolicy`, `listSettings`, `saveSetting`, `listAuditLogs`
Penugasan & absensi: `resolveAssignments`, `issueFaceChallenge`, `enrollFace`, `getFaceStatus`, `revokeFace`,
`verifyAndSubmit`, `startBreak`, `stopBreak`, `listAttendance`, `listLive`, `dashboardStats`,
`requestManualAttendance`, `listManualRequests`, `decideManualRequest`
Persetujuan & laporan: `listLeaveRequests`, `saveLeaveRequest`, `decideLeaveRequest`, `listCorrections`,
`saveCorrection`, `decideCorrection`, `reports`

Semua action (kecuali `login`, `bootstrap`, health check) memerlukan `token` sesi.

## D. Alur absensi di backend (`verifyAndSubmit`)

1. Validasi karyawan aktif, proyek `ACTIVE`, lokasi aktif.
2. Validasi `project_id`/`location_id` **wajib** berasal dari penugasan aktif (`resolveAssignments`).
3. `LockService.tryLock(20s)` pada `att:employee:project:date:type` → mencegah duplikasi/konkurensi.
4. Geofence: `haversine()` di server, bandingkan dengan radius lokasi; batas akurasi `max_gps_accuracy_m`.
5. Risk score lokasi (koordinat manual, akurasi tak realistis, koordinat di luar rentang).
6. Liveness: nonce sekali pakai di `CacheService` (TTL = `face.challenge_ttl_seconds`), semua tantangan wajib `passed` + `evidence > 0`.
7. Face 1:1: unseal template dari `BIOMETRIC_VAULT`, hitung jarak Euclidean 128-d, skor = `1 − d/2`,
   bandingkan dengan threshold server. Skor marginal (threshold − 0.05) → `PENDING_REVIEW`.
8. Tulis `ATTENDANCE` (timestamp server), simpan bukti JPEG ke `ATTENDANCE_EVIDENCE`, tulis `AUDIT_LOG`.
9. Hitung ulang jam kerja (`finalizeAttendance`) memakai kebijakan resolusi EMPLOYEE → PROJECT → DEPARTMENT → GLOBAL.

## E. Backup & retensi

* Harian: Time-driven trigger menyalin spreadsheet ke `ATTENDANCE_PRO/BACKUP` dan mengarsipkan baris `ATTENDANCE` > 90 hari.
* Bukti absensi & template: retensi `biometric.retention_days` (default 365).
* Penghapusan data karyawan: bila ada riwayat absensi → karyawan dinonaktifkan (data dipertahankan),
  template biometrik dihapus dari vault dan `FACE_REGISTRY.revoked_at` diisi.
* Trigger contoh (tambahkan di Apps Script):

```javascript
function dailyBackup() {
  var folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID'));
  var it = folder.getFoldersByName('BACKUP');
  var backup = it.hasNext() ? it.next() : folder.createFolder('BACKUP');
  var file = DriveApp.getFileById(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID'));
  file.makeCopy('ATTENDANCE_PRO-' + Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyyMMdd') + '.xlsx', backup);
}
```

## F. Kuota & kapasitas (50 karyawan)

* 50 karyawan × 2 transaksi/hari = ±100 POST/hari — jauh di bawah kuota Apps Script (20k URL Fetch/6 menit tidak relevan; batas runtime per eksekusi 6 menit; Web App sekitar 90 detik).
* Sheets: `ATTENDANCE` bertambah ±2.000 baris/bulan per 50 karyawan — gunakan arsip berkala ke sheet `BACKUP`/buaran bulanan agar performa `getValues()` tetap tinggi.
* Cache sesi memakai `CacheService` (TTL maksimum 6 jam per entri). Untuk sesi > 6 jam, panggil ulang `login`
  atau simpan sesi di `PropertiesService` (pola yang sama, dengan TTL manual).

## G. Checklist produksi

- [ ] `API_KEY` & `BIOMETRIC_SECRET` diisi, tidak pernah di-commit ke repo
- [ ] `setup()` dijalankan, semua tab + folder Drive terbentuk
- [ ] Web App di-deploy versi baru setiap perubahan kode (deploy → Manage deployments → Edit → New version)
- [ ] Akses folder `BIOMETRIC_VAULT` & `ATTENDANCE_EVIDENCE` dibatasi (share: admin + service account)
- [ ] Rate limit & lockout diuji (5 login gagal → lock 5 menit)
- [ ] Uji geofence: di dalam radius → berhasil; di luar radius → pengajuan manual tercatat
- [ ] Uji akurasi GPS > batas → diminta ambil ulang lokasi (tidak pernah dinyatakan valid)
- [ ] Uji template korup/salah kunci → pesan registrasi ulang, tidak crash
- [ ] Uji replay nonce → ditolak
- [ ] PWA terinstall di Android/iOS/Windows, offline shell muncul, absensi offline ditolak
- [ ] Audit trail berisi semua keputusan approval dan penolakan
