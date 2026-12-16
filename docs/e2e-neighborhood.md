# E2E CCTV, Community, pengelolaan warga, dan dashboard

```powershell
npx playwright test e2e/cctv.spec.ts e2e/community.spec.ts e2e/admin-users.spec.ts e2e/dashboard.spec.ts --project=chromium --workers=1
```

Isi `E2E_RESIDENT_*`, `E2E_RESIDENT_B_*`, dan `E2E_ADMIN_*` dengan dua warga berbeda dan akun pengurus. Fixture login menyiapkan `storageState` per akun dan worker saat dibutuhkan. Tes yang membuat atau mengubah data memerlukan `E2E_ALLOW_MUTATIONS=true` dan sebaiknya dijalankan pada database uji.

| Variabel | Fixture |
| --- | --- |
| `E2E_COMMUNITY_UPLOAD=true` | Aplikasi terhubung ke bucket uji yang dapat menerima dan menyajikan gambar lewat `/media`. Postingan uji dihapus dari feed. Berkas unggahan tetap berada di bucket sampai bucket uji dibersihkan |
| `E2E_PENDING_RESIDENT_ID` | ID pengguna untuk akun `E2E_RESIDENT_B_*` yang emailnya telah diverifikasi dan profil warganya masih pending. Tes mengembalikan profil ke pending |
| `E2E_MODERATION_PROJECT_ID` | ID proyek uji untuk dua komentar baru. Tes membersihkan kedua komentar |
| `E2E_SENTIMENT_PROJECT_ID` | ID proyek uji lain berstatus aktif yang muncul di endpoint prioritas |
| `E2E_AI_SANDBOX_URL` | Alamat simulator AI lokal untuk ADM-05 |

Untuk ADM-05, jalankan simulator dari terminal pertama.

```powershell
$env:E2E_AI_SANDBOX_URL = "http://127.0.0.1:3159"
node e2e/sentiment-sandbox.mjs
```

Atur aplikasi uji dengan `AI_SERVICE_URL=http://127.0.0.1:3159` dan `AI_SERVICE_API_KEY=livon-e2e-ai-key` sebelum menjalankannya. Berikan `E2E_AI_SANDBOX_URL=http://127.0.0.1:3159` juga pada proses Playwright. Simulator mengembalikan label dan skor deterministik untuk jalur normal serta HTTP 503 untuk jalur fallback. Livon menyimpan hasil dan menghitung agregat melalui endpoint normal.

CCTV-05 mencakup akses preview saat logout. Pengujian latensi dan penyambungan ulang sumber live tercatat sebagai terhalang karena build hanya menyediakan rekaman demo. Pada ADM-04, kartu **Total Comments** menampilkan partisipasi dari data vote, sesuai sumber yang dipakai dashboard saat ini.
