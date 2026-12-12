function corsOrigin(req: any): string | null {
  const allowed = (process.env.CORS_ORIGIN || "*").split(",").map((v) => v.trim());
  const origin = req.headers.origin;
  if (allowed.includes("*")) return "*";
  if (!origin || allowed.includes(origin)) return origin || allowed[0] || null;
  return null;
}

export default function handler(req: any, res: any) {
  const origin = corsOrigin(req);
  if (origin === null) {
    res.status(403).json({ success: false, error: "Origin tidak diizinkan." });
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-API-Key");
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ success: false, error: "Method tidak diizinkan." });
  return res.status(200).json({
    success: true,
    status: "ok",
    service: "qris-dinamis-api",
    timestamp: new Date().toISOString()
  });
}
