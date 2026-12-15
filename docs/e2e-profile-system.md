# E2E Profil, notifikasi, dan regresi lintas fitur

```powershell
npx playwright test e2e/profile.spec.ts e2e/system.spec.ts --project=chromium --workers=1
```

Gunakan dua warga uji yang berbeda melalui `E2E_RESIDENT_*` dan `E2E_RESIDENT_B_*`. Siapkan nama, nomor telepon, dan password yang diketahui. PROF-01 mengembalikan nama dan telepon semula. PROF-02 mengembalikan password setelah menguji perubahan. Skenario yang mengirim perubahan membutuhkan `E2E_ALLOW_MUTATIONS=true`.

| Fixture                           | Data yang dibutuhkan                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `E2E_PROF_UNREAD_NOTIFICATION_ID` | Notifikasi warga A yang belum dibaca. Tes read status mengembalikannya ke belum dibaca                   |
| `E2E_PROF_READ_NOTIFICATION_ID`   | Notifikasi warga A yang sudah dibaca dan menyimpan `projectId`                                           |
| `E2E_PROF_OTHER_NOTIFICATION_ID`  | Notifikasi terpisah milik warga B                                                                        |
| `E2E_SYS_DISPOSABLE_DB=true`      | Aplikasi khusus pengujian. SYS-03 membuat kategori baru yang tersisa sampai database fixture dibersihkan |
| Fixture pembayaran                | Jalankan simulator lokal sesuai [panduan billing](billing-care.md) untuk bagian pembayaran SYS-05        |

SYS-03 memakai developer untuk kategori dan proyek, admin untuk dashboard, serta akun pengelola berita untuk artikel. Aktifkan Redis pada aplikasi uji untuk menguji invalidasi cache yang sesungguhnya. Jalankan satu worker karena beberapa skenario mencocokkan perubahan jumlah global.

Untuk SYS-01, siapkan database uji dan buka aplikasi melalui supervisor. Supervisor mengganti proses Next.js dan memakai koneksi database uji yang sama.

```powershell
$env:E2E_BASE_URL = "http://127.0.0.1:3258"
$env:E2E_SYS_RESTART_URL = "http://127.0.0.1:3259"
$env:E2E_SYS_RESTART_TOKEN = "replace-with-a-test-only-token"
$env:E2E_SYS_DISPOSABLE_DB = "true"
$env:E2E_SYS_DEV = "true"
node e2e/system-server.mjs
```

Setel `DATABASE_URL` dan `NEXT_PUBLIC_APP_URL` untuk aplikasi uji. Di terminal Playwright, pakai alamat aplikasi, alamat supervisor, dan token yang sama. Jika menjalankan build yang sudah dikompilasi, gunakan supervisor tanpa `E2E_SYS_DEV=true`. Gunakan port berbeda jika simulator billing sudah memakai salah satu port contoh.
