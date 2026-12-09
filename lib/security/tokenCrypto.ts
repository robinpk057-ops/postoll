import crypto from "crypto";

const ENC_PREFIX = "enc:v1:";

function resolveAes256Key(): Buffer {
  assertTokenEncryptionKeyConfigured();
  const raw = (process.env.TOKEN_ENCRYPTION_KEY || "").trim();
  if (!raw) {
    throw new Error("TOKEN_ENCRYPTION_KEY is required for AES-256-GCM token operations");
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  const b64 = Buffer.from(raw, "base64");
  if (b64.length === 32) {
    return b64;
  }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function isEncryptedToken(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(ENC_PREFIX);
}

export function encryptTokenAes256Gcm(plaintext: string): string {
  if (isEncryptedToken(plaintext)) return plaintext;
  const key = resolveOAuthStateKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptTokenAes256Gcm(payload: string): string {
  if (!isEncryptedToken(payload)) return payload;
  const parts = payload.slice(ENC_PREFIX.length).split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted token format");
  }
  const [ivB64, tagB64, ctB64] = parts;
  const key = resolveOAuthStateKey();
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const ct = Buffer.from(ctB64, "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
  return decrypted.toString("utf8");
}

export async function backfillEncryptedTokens(params: {
  rows: Array<{ id: string; token: string | null | undefined }>;
  updateRow: (id: string, encryptedToken: string) => Promise<void>;
}): Promise<{ scanned: number; encrypted: number; skipped: number }> {
  let encrypted = 0;
  let skipped = 0;

  for (const row of params.rows) {
    if (!row.token || isEncryptedToken(row.token)) {
      skipped += 1;
      continue;
    }
    const cipherText = encryptTokenAes256Gcm(row.token);
    await params.updateRow(row.id, cipherText);
    encrypted += 1;
  }

  return { scanned: params.rows.length, encrypted, skipped };
}

export function createOAuthStateToken(payload: { userId: string; provider: string; issuedAtMs?: number }): string {
  const key = resolveOAuthStateKey();
  const body = Buffer.from(
    JSON.stringify({
      userId: payload.userId,
      provider: payload.provider,
      iat: payload.issuedAtMs ?? Date.now(),
      nonce: crypto.randomBytes(12).toString("hex"),
    }),
    "utf8"
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyOAuthStateToken(params: {
  state: string | null | undefined;
  expectedProvider?: string;
  maxAgeMs?: number;
  nowMs?: number;
}): { valid: boolean; userId?: string; provider?: string; reason?: string } {
  const raw = (params.state || "").trim();
  if (!raw || !raw.includes(".")) {
    return { valid: false, reason: "missing_or_malformed_state" };
  }
  const [body, sig] = raw.split(".");
  if (!body || !sig) {
    return { valid: false, reason: "invalid_state_parts" };
  }

  try {
    const key = resolveOAuthStateKey();
    const expectedSig = crypto.createHmac("sha256", key).update(body).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: "invalid_state_signature" };
    }

    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      userId?: string;
      provider?: string;
      iat?: number;
    };
    const maxAgeMs = params.maxAgeMs ?? 15 * 60 * 1000;
    const nowMs = params.nowMs ?? Date.now();
    if (typeof parsed.iat !== "number" || nowMs - parsed.iat > maxAgeMs) {
      return { valid: false, reason: "state_expired" };
    }
    if (params.expectedProvider && parsed.provider !== params.expectedProvider) {
      return { valid: false, reason: "provider_mismatch" };
    }
    if (!parsed.userId) {
      return { valid: false, reason: "missing_user_id" };
    }

    return { valid: true, userId: parsed.userId, provider: parsed.provider };
  } catch {
    return { valid: false, reason: "state_verification_failed" };
  }
}
const usedNonces = new Map<string, number>();

export function assertTokenEncryptionKeyConfigured(): void {
  if (!(process.env.TOKEN_ENCRYPTION_KEY || "").trim()) {
    throw new Error("FATAL: TOKEN_ENCRYPTION_KEY environment variable is missing.");
  }
}

export function consumeOAuthNonceOnce(nonce: string, nowMs: number = Date.now(), ttlMs: number = 10 * 60 * 1000): boolean {
  for (const [k, exp] of usedNonces.entries()) {
    if (exp <= nowMs) usedNonces.delete(k);
  }
  const clean = (nonce || "").trim();
  if (!clean || usedNonces.has(clean)) {
    return false;
  }
  usedNonces.set(clean, nowMs + ttlMs);
  return true;
}
function resolveOAuthStateKey(): Buffer {
  const dedicated = (process.env.TOKEN_STATE_KEY || "").trim();
  if (dedicated) {
    return crypto.createHash("sha256").update(dedicated, "utf8").digest();
  }
  const baseKey = resolveAes256Key();
  return crypto.createHmac("sha256", baseKey).update("postoll:oauth-state:v1", "utf8").digest();
}

export async function consumeOAuthNonceInDb(params: {
  supabaseAdmin: { from: (table: string) => any };
  nonce: string;
  ttlMs?: number;
  now?: Date;
}): Promise<boolean> {
  const clean = (params.nonce || "").trim();
  if (!clean) return false;
  const nowMs = (params.now ?? new Date()).getTime();
  const expiresAtIso = new Date(nowMs + (params.ttlMs ?? 10 * 60 * 1000)).toISOString();
  const { data, error } = await params.supabaseAdmin
    .from("oauth_state_nonces")
    .insert({ nonce: clean, expires_at: expiresAtIso, consumed_at: new Date(nowMs).toISOString() })
    .select("nonce")
    .maybeSingle();
  if (error || !data?.nonce) return false;
  return true;
}