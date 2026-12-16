# Menjalankan Testing Livon Secara Lokal

Dokumen ini menjelaskan cara menjalankan automated test Livon di komputer lokal. Test menggunakan **Node.js Test Runner** (`node:test`) dan dijalankan melalui script `test` di `package.json`. Test ini juga dijalankan otomatis oleh GitHub Actions saat ada push atau pull request.

## Prasyarat

- Node.js 22, agar versi lokal sama dengan versi yang digunakan workflow CI.
- npm.
- Terminal yang dibuka di folder `Livon/livon`.


## Persiapan pertama kali

Di folder `Livon/livon`, instal dependensi sesuai `package-lock.json`:
npm.cmd ci
Perintah ini menginstal dependensi proyek.

## Menjalankan semua test

Jalankan semua file test yang cocok dengan pola `tests/*.test.mjs`:

npm.cmd test

Script `test` di `package.json` menjalankan:

node --test "tests/*.test.mjs"

Node.js akan menampilkan hasil tiap test beserta jumlah yang lulus, gagal, atau dilewati. 

Di PowerShell Windows, gunakan `npm.cmd` jika pemanggilan `npm` terhalang oleh execution policy.



## Menjalankan pemeriksaan CI lain secara lokal

Untuk menjalankan lint:

di powershell
npm.cmd run lint

Workflow CI juga menjalankan prisma generate/validate, pemeriksaan TypeScript, dan build. Perintah terpisah dari `npm test`
