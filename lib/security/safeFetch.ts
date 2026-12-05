import dns from "dns/promises";
import net from "net";

export interface SafeFetchOptions {
  allowedHosts: readonly string[];
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  method?: "GET" | "HEAD";
}

export interface SafeFetchResult {
  response: Response;
  buffer: Buffer;
  finalUrl: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ALLOWED_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_BYTES = 15 * 1024 * 1024;
const MAX_ALLOWED_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;

export const DEFAULT_MEDIA_CDN_HOSTS = [
  "fbcdn.net",
  "*.fbcdn.net",
  "cdninstagram.com",
  "*.cdninstagram.com",
  "fbsbx.com",
  "*.fbsbx.com",
  "twimg.com",
  "*.twimg.com",
  "licdn.com",
  "*.licdn.com",
  "tiktokcdn.com",
  "*.tiktokcdn.com",
  "tiktokcdn-us.com",
  "*.tiktokcdn-us.com",
  "ytimg.com",
  "*.ytimg.com",
  "ggpht.com",
  "*.ggpht.com",
] as const;

export function getAllowedMediaHosts(extraHosts: readonly string[] = []): string[] {
  const hosts = new Set<string>(DEFAULT_MEDIA_CDN_HOSTS);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabaseUrl) {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.hostname) {
        hosts.add(parsed.hostname.toLowerCase());
      }
    } catch {
      // Ignore malformed env URL
    }
  }
  for (const h of extraHosts) {
    if (h.trim()) hosts.add(h.trim().toLowerCase());
  }
  return Array.from(hosts);
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split("%")[0];
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice("::ffff:".length);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
  }
  const firstHextet = parseInt(normalized.split(":")[0] || "0", 16);
  if (Number.isNaN(firstHextet)) return true;
  if ((firstHextet & 0xfe00) === 0xfc00) return true;
  if ((firstHextet & 0xffc0) === 0xfe80) return true;
  if ((firstHextet & 0xff00) === 0xff00) return true;
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrReservedIpv4(ip);
  if (family === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

function isHostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, "");
  if (!clean || clean === "localhost" || clean.endsWith(".localhost") || clean.endsWith(".local")) {
    return false;
  }
  if (net.isIP(clean)) {
    return false;
  }
  return allowedHosts.some((entry) => {
    const rule = entry.toLowerCase().replace(/^\*\./, "");
    if (entry.startsWith("*.")) {
      return clean === rule || clean.endsWith(`.${rule}`);
    }
    return clean === rule;
  });
}

async function assertTargetSafe(urlObj: URL, allowedHosts: readonly string[]): Promise<void> {
  if (urlObj.protocol !== "https:") {
    throw new Error("Only HTTPS URLs are permitted.");
  }
  if (urlObj.username || urlObj.password) {
    throw new Error("URLs with embedded credentials are not permitted.");
  }
  if (!isHostAllowed(urlObj.hostname, allowedHosts)) {
    throw new Error("Target host is not in the allowlist.");
  }
  if (net.isIP(urlObj.hostname) && isBlockedIpAddress(urlObj.hostname)) {
    throw new Error("Target IP address is blocked.");
  }

  const records = await dns.lookup(urlObj.hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error("Target host failed DNS resolution.");
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error("Target host resolves to a restricted IP address.");
    }
  }
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error("Remote response exceeds maximum allowed size.");
    }
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("Remote response exceeds maximum allowed size.");
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks, total);
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
  const timeoutMs = Math.min(
    Math.max(500, options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    MAX_ALLOWED_TIMEOUT_MS
  );
  const maxBytes = Math.min(
    Math.max(1024, options.maxBytes ?? DEFAULT_MAX_BYTES),
    MAX_ALLOWED_BYTES
  );
  const maxRedirects = Math.max(0, options.maxRedirects ?? DEFAULT_MAX_REDIRECTS);
  const method = options.method ?? "GET";

  let currentUrl: URL;
  try {
    currentUrl = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format.");
  }

  let redirects = 0;
  while (true) {
    await assertTargetSafe(currentUrl, options.allowedHosts);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(currentUrl.toString(), {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: options.headers,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new Error("Redirect response missing Location header.");
        }
        if (redirects >= maxRedirects) {
          throw new Error("Too many redirects.");
        }
        currentUrl = new URL(location, currentUrl);
        redirects += 1;
        continue;
      }

      const buffer = await readBodyWithLimit(res, maxBytes);
      return {
        response: res,
        buffer,
        finalUrl: currentUrl.toString(),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}