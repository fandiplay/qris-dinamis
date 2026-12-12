# QRIS Dinamis REST API

API berjalan sebagai Vercel Functions saat repository ini di-deploy ke Vercel.

## Deploy ke Vercel

1. Import repository GitHub ini ke Vercel.
2. Framework Preset: Vite.
3. Root Directory: ./ (root repository).
4. Build Command: npm run build.
5. Deploy. Folder api/ otomatis dipetakan menjadi Vercel Functions.

Tidak perlu menjalankan npm run api di Vercel. Endpoint dijalankan per-request sebagai function.

## Endpoints

- GET /api/health — health check.
- POST /api/qris/dynamic — konversi QRIS statis menjadi dinamis.
- POST /api/qris/convert — alias endpoint konversi.

Request JSON:

    {
      "qris": "STATIC_QRIS_STRING",
      "amount": 25000,
      "fee": { "type": "fixed", "value": 1000 }
    }

Field fee opsional. Tipe yang didukung: fixed dan percentage.

Contoh browser:

    const response = await fetch("https://YOUR_PROJECT.vercel.app/api/qris/dynamic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ qris: "STATIC_QRIS_STRING", amount: 25000 })
    });
    const result = await response.json();
    if (!result.success) throw new Error(result.error);
    document.querySelector("#qr-image").src = result.data.qrImageDataUrl;

## Environment variables

Atur di Vercel Project Settings → Environment Variables:

- CORS_ORIGIN: daftar origin dipisahkan koma, atau * (default).
- API_KEY: API key opsional. Jangan pernah menaruh secret ini di JavaScript frontend publik.

CORS bukan autentikasi. Rate limiting in-memory server biasa tidak dipakai karena instance serverless dapat berubah dan bertambah; tambahkan rate limiting terpusat/proteksi platform sebelum menerima trafik besar.

Batas body function: 16 KB.

API ini hanya mengubah payload QRIS statis menjadi dinamis dan menghasilkan gambar QR. API tidak membuat transaksi, menerima notifikasi pembayaran, atau memverifikasi pembayaran.


## Decode QR Image to QRIS String

- `POST /api/qris/decode` — decode QR Code dari gambar PNG Base64 atau Data URL.

Request JSON:

    {
      "image": "data:image/png;base64,iVBORw0KGgo..."
    }

Field `image` juga dapat berisi Base64 mentah (tanpa prefix Data URL). Batas ukuran gambar 4 MB dan resolusi maksimum 16 megapiksel. Saat ini hanya PNG yang didukung.

Contoh JavaScript:

    const response = await fetch("https://YOUR_PROJECT.vercel.app/api/qris/decode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: pngDataUrl })
    });
    const result = await response.json();
    if (!result.success) throw new Error(result.error);
    console.log(result.data.qrisString);

API membaca QR Code, lalu memvalidasi struktur TLV dan CRC QRIS. QR Code biasa atau payload yang CRC-nya salah akan ditolak.
