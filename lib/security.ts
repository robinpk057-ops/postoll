import { createClient as createServiceClient } from "@supabase/supabase-js";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: string;
  retryAfterSeconds: number;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  normalized?: string;
}

export interface PasswordChecklistItem {
  key: string;
  label: string;
  met: boolean;
}

export type PasswordChecklist = PasswordChecklistItem[] & {
  minLength: boolean;
  hasAlphabet: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
};

function getRateLimitAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createServiceClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function getClientIp(input: Request | Headers): string {
  const headers = input instanceof Headers ? input : input.headers;
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first.slice(0, 128);
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 128);
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 128);
  return "unknown";
}

/**
 * DB-backed rate limiter delegating to Postgres RPC `check_rate_limit`.
 * `windowMs` is accepted in milliseconds and converted to whole seconds.
 * Defaults to fail-closed (`"closed"`) when Supabase service credentials or RPC
 * execution are unavailable; `"open"` is allowed only for explicit low-risk public reads.
 */
export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  failMode: "closed" | "open" = "closed"
): Promise<RateLimitResult> {
  const safeKey = key.trim().slice(0, 240);
  const safeMax = Math.max(1, Math.floor(maxRequests));
  const safeWindowSeconds = Math.max(1, Math.ceil(Math.max(1, windowMs) / 1000));
  const fallbackReset = new Date(Date.now() + safeWindowSeconds * 1000).toISOString();

  if (!safeKey) {
    return {
      allowed: failMode === "open",
      remaining: 0,
      resetAt: fallbackReset,
      retryAfterSeconds: safeWindowSeconds,
    };
  }

  const admin = getRateLimitAdmin();
  if (!admin) {
    console.error("Rate limit check failed: missing Supabase service configuration");
    return {
      allowed: failMode === "open",
      remaining: 0,
      resetAt: fallbackReset,
      retryAfterSeconds: safeWindowSeconds,
    };
  }

  const { data, error } = await admin.rpc("check_rate_limit", {
    p_key: safeKey,
    p_max_requests: safeMax,
    p_window_seconds: safeWindowSeconds,
  });

  if (error) {
    console.error("check_rate_limit RPC error:", error);
    return {
      allowed: failMode === "open",
      remaining: 0,
      resetAt: fallbackReset,
      retryAfterSeconds: safeWindowSeconds,
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.allowed !== "boolean") {
    return {
      allowed: failMode === "open",
      remaining: 0,
      resetAt: fallbackReset,
      retryAfterSeconds: safeWindowSeconds,
    };
  }

  const resetAt = typeof row.reset_at === "string" ? row.reset_at : fallbackReset;
  const resetMs = Date.parse(resetAt);
  const retryAfterSeconds = Number.isFinite(resetMs)
    ? Math.max(1, Math.ceil((resetMs - Date.now()) / 1000))
    : safeWindowSeconds;

  return {
    allowed: row.allowed,
    remaining: typeof row.remaining === "number" ? row.remaining : 0,
    resetAt,
    retryAfterSeconds,
  };
}

export function validateEmailAddress(email: string): ValidationResult {
  const trimmed = email.trim();
  if (!trimmed) {
    return { valid: false, error: "Email address is required." };
  }
  if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return { valid: false, error: "Enter a valid email address." };
  }
  return { valid: true, normalized: trimmed.toLowerCase() };
}

export function getPasswordChecklist(password: string): PasswordChecklist {
  const minLength = password.length >= 8;
  const hasAlphabet = /[A-Za-z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  const list = [
    { key: "length", label: "At least 8 characters", met: minLength },
    { key: "alphabet", label: "Contains a letter", met: hasAlphabet },
    { key: "number", label: "Contains a number", met: hasNumber },
    { key: "special", label: "Contains a special character", met: hasSpecial },
  ] as PasswordChecklist;

  list.minLength = minLength;
  list.hasAlphabet = hasAlphabet;
  list.hasNumber = hasNumber;
  list.hasSpecial = hasSpecial;
  return list;
}

export function validateStrongPassword(password: string): ValidationResult {
  const checklist = getPasswordChecklist(password);
  if (!checklist.minLength) {
    return { valid: false, error: "Password must be at least 8 characters." };
  }
  if (!checklist.hasAlphabet) {
    return { valid: false, error: "Password must include at least one letter." };
  }
  if (!checklist.hasNumber) {
    return { valid: false, error: "Password must include at least one number." };
  }
  if (!checklist.hasSpecial) {
    return { valid: false, error: "Password must include at least one special character." };
  }
  return { valid: true };
}

export function validateFullName(name: string): ValidationResult {
  const trimmed = name.trim();
  if (trimmed.length < 2) {
    return { valid: false, error: "Full name must be at least 2 characters." };
  }
  if (trimmed.length > 120) {
    return { valid: false, error: "Full name is too long." };
  }
  return { valid: true, normalized: trimmed };
}

export function validateInstagramUsername(username: string): ValidationResult {
  const cleaned = username.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9._]{1,30}$/.test(cleaned)) {
    return {
      valid: false,
      error: "Username must be 1-30 letters, numbers, periods, or underscores.",
    };
  }
  return { valid: true, normalized: cleaned };
}