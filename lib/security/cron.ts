import crypto from "crypto";

export function verifyCronSecret(request: Request): boolean {
  const expected = (process.env.CRON_SECRET || "").trim();
  if (!expected) return false;
  const auth = (request.headers.get("authorization") || "").trim();
  const prefix = "Bearer ";
  if (!auth.startsWith(prefix)) return false;
  const token = auth.slice(prefix.length).trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}