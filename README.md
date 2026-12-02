# RayyFitness — Sistem Membership Digital & Check-In QR

Aplikasi web lokal untuk mendigitalisasi kartu membership bulanan **RayyFitness**, sehingga member cukup menyimpan **gambar Kartu Membership Digital (PNG)** yang dikirim ke WhatsApp mereka dan memindai QR Code-nya saat Check-in & Check-out di resepsionis.

## Cara Menjalankan

1. **Cara paling mudah (Windows):** klik dua kali file `start-rayyfitness.bat`.
2. **Atau lewat terminal:**
   ```powershell
   cd c:\GYM
   "C:\Program Files\nodejs\node.exe" server.js
   ```
3. Buka browser dan akses `http://localhost:3000`.

## Menjalankan Langsung di HP Android (HP Menjadi Server Lokal)

Aplikasi ini memakai modul Node.js murni (`node:sqlite`, `qrcode`, `jsqr`) tanpa kompilasi C++, sehingga **HP Android sendiri bisa menjadi server lokal** menggunakan **Termux** (tanpa laptop, tanpa hosting, dan kamera scan QR langsung jalan di `http://localhost:3000`):

1. Install aplikasi **Termux** di HP Android (disarankan unduh versi terbaru dari **F-Droid** atau GitHub resmi Termux, bukan versi lama di Play Store).
2. Salin folder `GYM` (dari laptop `c:\GYM`) ke penyimpanan HP, misalnya ke folder `Download/GYM`.
3. Buka **Termux** lalu jalankan perintah berikut satu per satu:
   ```bash
   termux-setup-storage
   cp -r ~/storage/downloads/GYM ~/rayyfitness
   cd ~/rayyfitness
   bash start-termux.sh
   ```
   *(Skrip `start-termux.sh` otomatis mengecek/install Node.js jika belum ada dan menyalakan server lokal di HP.)*
4. Buka **Google Chrome** di HP tersebut dan kunjungi **`http://localhost:3000`**.
5. Karena alamatnya `http://localhost:3000` langsung di HP itu sendiri, **kamera HP untuk scan QR & foto member langsung aktif** tanpa perlu HTTPS, dan seluruh database SQLite (`data/rayyfitness.db`) tersimpan aman di HP tersebut.
6. *(Opsional)* Di Chrome HP, pilih titik tiga ⋮ → **Tambahkan ke layar utama** agar cepat dibuka seperti aplikasi.

*(Catatan: Untuk iPhone/iOS, Apple membatasi server Node.js lokal seperti Termux di perangkat.)*

## Akun Login Bawaan

- **Admin:** username `admin`, password `admin123`
- **Resepsionis:** username `kasir`, password `kasir123`

*(Disarankan segera mengganti password di menu **Paket & Pengaturan**.)*

## Alur Penggunaan di Meja Resepsionis

1. **Pendaftaran Member & Kirim Kartu ke WhatsApp:**
   - Buka menu **Data Member & Kartu** -> **+ Tambah Member**.
   - Isi data member (bisa langsung ambil foto dari webcam atau upload foto), pilih paket, lalu simpan.
   - Kartu membership digital otomatis muncul. Klik **Salin Kartu & Buka WhatsApp** — gambar kartu otomatis tersalin ke clipboard (atau terunduh sebagai PNG jika browser tidak mendukung) dan WhatsApp Web/App terbuka ke nomor member dengan pesan terisi otomatis. Anda tinggal tekan **Ctrl+V** lalu kirim.
2. **Check-in & Check-out Latihan:**
   - Buka menu **Scan Check-In / Out**.
   - Aktifkan **Kamera** untuk scan QR Code dari layar HP member, **atau** gunakan **USB Barcode/QR Scanner** / ketik ID Member (mis. `RF-0001`).
   - Mode **Otomatis** langsung mencatat **Check-in** saat member datang, dan mencatat **Check-out** (+ durasi latihan) saat scan kedua ketika pulang.
   - Jika membership sudah **Expired**, sistem otomatis menolak check-in dan menyediakan tombol cepat **Perpanjang Paket Sekarang**.
3. **Pengingat Hampir Habis & Perpanjangan:**
   - Di **Beranda** atau tab filter **Hampir Habis / Expired**, klik tombol **WA** untuk mengirim pesan pengingat perpanjangan 1-klik.
   - Klik **Perpanjang** untuk mencatat pembayaran perpanjangan (Cash / QRIS / Transfer) dan memperbarui masa berlaku kartu.
