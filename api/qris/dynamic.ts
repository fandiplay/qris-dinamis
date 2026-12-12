import QRCode from "qrcode";

type TLV = { tag: string; value: string; children?: TLV[] };
type Fee = { type: "fixed" | "percentage"; value: number };

const TAG_NAMES: Record<string, string> = {};
const NESTED_TAGS = new Set([...Array.from({ length: 26 }, (_, i) => String(i + 26).padStart(2, "0")), "62"]);

function parseTLV(data: string): TLV[] {
  const elements: TLV[] = [];
  let pos = 0;
  while (pos + 4 <= data.length) {
    const tag = data.slice(pos, pos + 2);
    const length = Number.parseInt(data.slice(pos + 2, pos + 4), 10);
    if (!Number.isFinite(length) || pos + 4 + length > data.length) break;
    const value = data.slice(pos + 4, pos + 4 + length);
    const element: TLV = { tag, value };
    if (NESTED_TAGS.has(tag)) element.children = parseTLV(value);
    elements.push(element);
    pos += 4 + length;
  }
  return elements;
}

function crc16(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function validateQRIS(input: string): string[] {
  const errors: string[] = [];
  const value = input.trim();
  if (!value.startsWith("000201")) errors.push('QRIS must start with Payload Format Indicator "000201"');
  if (value.length < 20) return [...errors, "QRIS string is too short"];
  const calculated = crc16(value.slice(0, -4) + (value.slice(-8, -4) === "6304" ? "" : ""));
  const declared = value.slice(-4).toUpperCase();
  if (declared !== calculated) errors.push(`CRC mismatch: expected ${calculated}, got ${declared}`);
  const elements = parseTLV(value);
  if (!elements.length) return [...errors, "Failed to parse any TLV elements"];
  const tags = new Set(elements.map((item) => item.tag));
  for (const tag of ["00", "01", "52", "53", "58", "59", "60", "63"]) {
    if (!tags.has(tag)) errors.push(`Missing required tag ${tag}`);
  }
  const method = elements.find((item) => item.tag === "01")?.value;
  if (method && method !== "11" && method !== "12") errors.push("Invalid Point of Initiation Method");
  if (!elements.some((item) => Number(item.tag) >= 26 && Number(item.tag) <= 51)) errors.push("No Merchant Account Information found");
  return errors;
}

function buildTLV(items: TLV[]): string {
  return items.map((item) => {
    const value = item.children ? buildTLV(item.children) : item.value;
    return item.tag + value.length.toString().padStart(2, "0") + value;
  }).join("");
}

function convertQRIS(input: string, amount: number, fee?: Fee): string {
  const result: TLV[] = [];
  let inserted = false;
  for (const item of parseTLV(input)) {
    if (["54", "55", "56", "57", "63"].includes(item.tag)) continue;
    if (item.tag === "01") {
      result.push({ tag: "01", value: "12" });
      continue;
    }
    if (item.tag === "58" && !inserted) {
      result.push({ tag: "54", value: String(amount) });
      if (fee) {
        result.push({ tag: "55", value: fee.type === "fixed" ? "02" : "03" });
        result.push({ tag: fee.type === "fixed" ? "56" : "57", value: String(fee.value) });
      }
      inserted = true;
    }
    result.push(item);
  }
  const payload = buildTLV(result) + "6304";
  return payload + crc16(payload);
}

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
  if (origin === null) return res.status(403).json({ success: false, error: "Origin tidak diizinkan." });
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-API-Key");
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ success: false, error: "Method tidak diizinkan." });

  const apiKey = process.env.API_KEY || "";
  if (apiKey && req.headers["x-api-key"] !== apiKey) return res.status(401).json({ success: false, error: "API key tidak valid atau tidak diberikan." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const { qris, amount, fee } = body || {};
    if (typeof qris !== "string" || qris.trim().length < 20 || qris.length > 5000) return res.status(400).json({ success: false, error: "Field qris wajib berupa string QRIS yang valid (maksimum 5000 karakter)." });
    if (!Number.isSafeInteger(amount) || amount <= 0) return res.status(400).json({ success: false, error: "Field amount wajib berupa bilangan bulat positif." });
    if (fee !== undefined && (!fee || !["fixed", "percentage"].includes(fee.type) || typeof fee.value !== "number" || !Number.isFinite(fee.value) || fee.value < 0 || (fee.type === "percentage" && fee.value > 100))) {
      return res.status(400).json({ success: false, error: "fee harus berisi type fixed/percentage dan value angka non-negatif; persentase maksimal 100." });
    }

    const sourceQRIS = qris.trim();
    const sourceErrors = validateQRIS(sourceQRIS);
    if (sourceErrors.length) return res.status(422).json({ success: false, error: "QRIS sumber tidak valid.", details: sourceErrors });
    const sourceElements = parseTLV(sourceQRIS);
    if (sourceElements.find((item) => item.tag === "01")?.value !== "11") return res.status(422).json({ success: false, error: "QRIS sumber harus bertipe statis." });

    const find = (tag: string) => sourceElements.find((item) => item.tag === tag)?.value ?? "";
    const dynamicQRIS = convertQRIS(sourceQRIS, amount, fee);
    const resultErrors = validateQRIS(dynamicQRIS);
    if (resultErrors.length) return res.status(422).json({ success: false, error: "Validasi hasil QRIS dinamis gagal.", details: resultErrors });

    const qrImage = await QRCode.toDataURL(dynamicQRIS, { errorCorrectionLevel: "M", margin: 2, width: 512 });
    return res.status(200).json({
      success: true,
      data: {
        amount,
        fee: fee || null,
        merchant: { name: find("59"), city: find("60"), currency: find("53") || "360" },
        qrisString: dynamicQRIS,
        qrImageDataUrl: qrImage,
        qrImageBase64: qrImage.split(",")[1]
      },
      note: "Ini hanya mengubah payload QRIS statis menjadi dinamis. API ini tidak memproses atau memverifikasi pembayaran."
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Terjadi kesalahan internal.";
    return res.status(message.toLowerCase().includes("json") ? 400 : 500).json({ success: false, error: message });
  }
}
