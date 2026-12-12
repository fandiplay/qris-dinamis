import QRCode from "qrcode";
import { convertQRIS, parseQRIS, validateQRIS } from "../../src/core/index.ts";

function corsOrigin(req: any): string | null {
  const allowed = (process.env.CORS_ORIGIN || "*").split(",").map((v) => v.trim());
  const origin = req.headers.origin;
  if (allowed.includes("*")) return "*";
  if (!origin || allowed.includes(origin)) return origin || allowed[0] || null;
  return null;
}

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(req: any, res: any) {
  const origin = corsOrigin(req);
  if (origin === null) {
    res.status(403).json({ success: false, error: "Origin tidak diizinkan." });
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-API-Key");
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ success: false, error: "Method tidak diizinkan." });

  const apiKey = process.env.API_KEY || "";
  if (apiKey && req.headers["x-api-key"] !== apiKey) {
    return res.status(401).json({ success: false, error: "API key tidak valid atau tidak diberikan." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const { qris, amount, fee } = body || {};
    if (typeof qris !== "string" || qris.trim().length < 20 || qris.length > 5000) {
      return res.status(400).json({ success: false, error: "Field qris wajib berupa string QRIS yang valid (maksimum 5000 karakter)." });
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return res.status(400).json({ success: false, error: "Field amount wajib berupa bilangan bulat positif." });
    }
    if (fee !== undefined) {
      if (!fee || !["fixed", "percentage"].includes(fee.type) || typeof fee.value !== "number" || !Number.isFinite(fee.value) || fee.value < 0) {
        return res.status(400).json({ success: false, error: "fee harus berisi type fixed/percentage dan value angka non-negatif." });
      }
      if (fee.type === "percentage" && fee.value > 100) {
        return res.status(400).json({ success: false, error: "Persentase fee tidak boleh lebih dari 100." });
      }
    }
    const sourceQRIS = qris.trim();
    const originalValidation = validateQRIS(sourceQRIS);
    if (!originalValidation.valid) {
      return res.status(422).json({ success: false, error: "QRIS sumber tidak valid.", details: originalValidation.errors });
    }
    const sourceData = parseQRIS(sourceQRIS);
    if (sourceData.method !== "static") {
      return res.status(422).json({ success: false, error: "QRIS sumber harus bertipe statis." });
    }
    const dynamicQRIS = convertQRIS(sourceQRIS, { amount, ...(fee ? { fee } : {}) });
    const resultValidation = validateQRIS(dynamicQRIS);
    if (!resultValidation.valid) {
      return res.status(422).json({ success: false, error: "Validasi hasil QRIS dinamis gagal.", details: resultValidation.errors });
    }
    const qrImage = await QRCode.toDataURL(dynamicQRIS, { errorCorrectionLevel: "M", margin: 2, width: 512 });
    return res.status(200).json({
      success: true,
      data: {
        amount,
        fee: fee || null,
        merchant: { name: sourceData.merchantName, city: sourceData.merchantCity, currency: sourceData.currency },
        qrisString: dynamicQRIS,
        qrImageDataUrl: qrImage,
        qrImageBase64: qrImage.split(",")[1]
      },
      note: "Ini hanya mengubah payload QRIS statis menjadi dinamis. API ini tidak memproses atau memverifikasi pembayaran."
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Terjadi kesalahan internal.";
    const status = message.includes("JSON") ? 400 : 422;
    return res.status(status).json({ success: false, error: message });
  }
}
