import { createServer } from "node:http";
import QRCode from "qrcode";
import { convertQRIS, parseQRIS, validateQRIS } from "../src/core/index.ts";

const PORT = Number(process.env.API_PORT || process.env.PORT || 3001);
const API_KEY = process.env.API_KEY || "";
const allowedOrigins = (process.env.CORS_ORIGIN || "*").split(",").map((v) => v.trim());
const WINDOW_MS = 60_000;
const MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX || 60);
const MAX_BODY_BYTES = 16 * 1024;
const requests = new Map();

function send(res, status, payload, origin = "*") {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });
  res.end(JSON.stringify(payload));
}

function getCorsOrigin(req) {
  const origin = req.headers.origin;
  if (allowedOrigins.includes("*")) return "*";
  if (!origin || allowedOrigins.includes(origin)) return origin || allowedOrigins[0];
  return null;
}

function rateLimit(req) {
  // Use the socket address rather than a client-supplied X-Forwarded-For header.
  const ip = req.socket.remoteAddress || "unknown";
  const now = Date.now();

  if (requests.size > 10_000) {
    for (const [key, value] of requests) {
      if (now - value.start >= WINDOW_MS) requests.delete(key);
    }
  }

  const current = requests.get(ip);
  if (!current || now - current.start >= WINDOW_MS) {
    requests.set(ip, { start: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= MAX_REQUESTS;
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body terlalu besar (maksimum 16 KB).");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Body harus berupa JSON yang valid.");
  }
}

const server = createServer(async (req, res) => {
  const origin = getCorsOrigin(req);
  if (origin === null) return send(res, 403, { success: false, error: "Origin tidak diizinkan." }, "null");

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    });
    return res.end();
  }

  const url = new URL(req.url || "/", "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, { success: true, status: "ok", service: "qris-dinamis-api", timestamp: new Date().toISOString() }, origin);
  }

  if (req.method !== "POST" || !["/api/qris/dynamic", "/api/qris/convert"].includes(url.pathname)) {
    return send(res, 404, { success: false, error: "Endpoint tidak ditemukan." }, origin);
  }

  if (!rateLimit(req)) {
    return send(res, 429, { success: false, error: "Terlalu banyak request. Coba lagi sebentar." }, origin);
  }

  if (API_KEY && req.headers["x-api-key"] !== API_KEY) {
    return send(res, 401, { success: false, error: "API key tidak valid atau tidak diberikan." }, origin);
  }

  try {
    const body = await readJson(req);
    const { qris, amount, fee } = body || {};

    if (typeof qris !== "string" || qris.trim().length < 20 || qris.length > 5000) {
      return send(res, 400, { success: false, error: "Field qris wajib berupa string QRIS yang valid (maksimum 5000 karakter)." }, origin);
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return send(res, 400, { success: false, error: "Field amount wajib berupa bilangan bulat positif." }, origin);
    }
    if (fee !== undefined) {
      if (!fee || !["fixed", "percentage"].includes(fee.type) || typeof fee.value !== "number" || !Number.isFinite(fee.value) || fee.value < 0) {
        return send(res, 400, { success: false, error: "fee harus berisi type fixed/percentage dan value angka non-negatif." }, origin);
      }
      if (fee.type === "percentage" && fee.value > 100) {
        return send(res, 400, { success: false, error: "Persentase fee tidak boleh lebih dari 100." }, origin);
      }
    }

    const originalValidation = validateQRIS(qris.trim());
    if (!originalValidation.valid) {
      return send(res, 422, { success: false, error: "QRIS sumber tidak valid.", details: originalValidation.errors }, origin);
    }

    const sourceData = parseQRIS(qris.trim());
    if (sourceData.method !== "static") {
      return send(res, 422, { success: false, error: "QRIS sumber harus bertipe statis." }, origin);
    }

    const dynamicQRIS = convertQRIS(qris.trim(), { amount, ...(fee ? { fee } : {}) });
    const resultValidation = validateQRIS(dynamicQRIS);
    if (!resultValidation.valid) {
      return send(res, 422, { success: false, error: "Validasi hasil QRIS dinamis gagal.", details: resultValidation.errors }, origin);
    }

    const qrImage = await QRCode.toDataURL(dynamicQRIS, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 512,
    });

    return send(res, 200, {
      success: true,
      data: {
        amount,
        fee: fee || null,
        merchant: {
          name: sourceData.merchantName,
          city: sourceData.merchantCity,
          currency: sourceData.currency,
        },
        qrisString: dynamicQRIS,
        qrImageDataUrl: qrImage,
        qrImageBase64: qrImage.split(",")[1],
      },
      note: "Ini hanya mengubah payload QRIS statis menjadi dinamis. API ini tidak memproses atau memverifikasi pembayaran.",
    }, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Terjadi kesalahan internal.";
    const status = message.includes("terlalu besar") || message.includes("JSON") ? 400 : 422;
    return send(res, status, { success: false, error: message }, origin);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`QRIS Dinamis API running at http://0.0.0.0:${PORT}`);
});
