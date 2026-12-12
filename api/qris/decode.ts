import jsQR from "jsqr";
// @ts-ignore pngjs does not publish bundled TypeScript declarations.
import { PNG } from "pngjs";

type TLV = { tag: string; value: string };

function parseTLV(input: string): TLV[] | null {
  const out: TLV[] = [];
  let offset = 0;
  while (offset < input.length) {
    if (offset + 4 > input.length) return null;
    const tag = input.slice(offset, offset + 2);
    const lenText = input.slice(offset + 2, offset + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenText)) return null;
    const length = Number(lenText);
    const start = offset + 4;
    const end = start + length;
    if (end > input.length) return null;
    out.push({ tag, value: input.slice(start, end) });
    offset = end;
  }
  return out;
}

function crc16(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function validateQRIS(value: string) {
  const errors: string[] = [];
  if (!value.startsWith("000201")) errors.push("Payload Format Indicator tidak valid.");
  if (value.length < 20) errors.push("QRIS terlalu pendek.");
  if (!value.endsWith(value.slice(-4))) errors.push("QRIS tidak lengkap.");
  const fields = parseTLV(value);
  if (!fields) errors.push("Struktur TLV QRIS tidak valid.");
  if (fields) {
    const tags = new Set(fields.map((field) => field.tag));
    for (const tag of ["00", "01", "52", "53", "58", "59", "60", "63"]) {
      if (!tags.has(tag)) errors.push(`Tag wajib ${tag} tidak ditemukan.`);
    }
    if (!fields.some((field) => Number(field.tag) >= 26 && Number(field.tag) <= 51)) {
      errors.push("Merchant Account Information tidak ditemukan.");
    }
    const crcField = fields[fields.length - 1];
    if (!crcField || crcField.tag !== "63" || crcField.value.length !== 4) {
      errors.push("Field CRC QRIS tidak valid.");
    } else {
      const expected = crc16(value.slice(0, -4));
      if (crcField.value.toUpperCase() !== expected) errors.push("CRC QRIS tidak cocok.");
    }
  }
  return { valid: errors.length === 0, errors, fields: fields || [] };
}

function corsOrigin(req: any): string | null {
  const allowed = (process.env.CORS_ORIGIN || "*").split(",").map((v) => v.trim());
  const origin = req.headers.origin;
  if (allowed.includes("*")) return "*";
  if (!origin || allowed.includes(origin)) return origin || allowed[0] || null;
  return null;
}

export const config = { api: { bodyParser: { sizeLimit: "6mb" } } };

export default async function handler(req: any, res: any) {
  const origin = corsOrigin(req);
  if (origin === null) return res.status(403).json({ success: false, error: "Origin tidak diizinkan." });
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
    const image = body?.image;
    if (typeof image !== "string" || !image.length) {
      return res.status(400).json({ success: false, error: "Field image wajib berisi Base64 atau Data URL gambar PNG." });
    }

    const match = image.match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i);
    const base64 = match ? match[1] : image;
    if (base64.length > 5_600_000 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) {
      return res.status(413).json({ success: false, error: "Base64 tidak valid atau gambar melebihi batas 4 MB." });
    }

    const buffer = Buffer.from(base64.replace(/\s/g, ""), "base64");
    if (!buffer.length || buffer.length > 4 * 1024 * 1024 || buffer.toString("base64").replace(/=+$/, "") !== base64.replace(/\s/g, "").replace(/=+$/, "")) {
      return res.status(400).json({ success: false, error: "Data Base64 gambar tidak valid." });
    }
    if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
      return res.status(415).json({ success: false, error: "Format saat ini hanya mendukung PNG." });
    }

    const png = PNG.sync.read(buffer, { maxResolutionInMP: 16, maxMemoryUsageInMB: 64 });
    if (png.width * png.height > 16_000_000) {
      return res.status(413).json({ success: false, error: "Resolusi gambar terlalu besar." });
    }
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height, {
      inversionAttempts: "attemptBoth"
    });
    if (!decoded) return res.status(422).json({ success: false, error: "QR Code tidak ditemukan atau gambar tidak terbaca." });

    const qrisString = decoded.data.trim();
    const validation = validateQRIS(qrisString);
    if (!validation.valid) {
      return res.status(422).json({
        success: false,
        error: "QR Code terbaca, tetapi isinya bukan QRIS valid.",
        details: validation.errors,
        decodedText: qrisString
      });
    }

    const get = (tag: string) => validation.fields.find((field) => field.tag === tag)?.value || "";
    return res.status(200).json({
      success: true,
      data: {
        qrisString,
        format: "QRIS",
        valid: true,
        merchant: { name: get("59"), city: get("60"), currency: get("53") }
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal membaca gambar.";
    return res.status(400).json({ success: false, error: message });
  }
}
