export const META_GRAPH_VERSION = (process.env.META_GRAPH_VERSION || "v21.0").trim() || "v21.0";

export function getMetaGraphBaseUrl(version: string = META_GRAPH_VERSION): string {
  const cleanVer = version.replace(/^\/+|\/+$/g, "");
  return `https://graph.facebook.com/${cleanVer}`;
}

export function validatePlatformPublishInput(params: {
  platform: string;
  mediaUrl?: string | null;
  caption?: string | null;
  accountId?: string | null;
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const platform = (params.platform || "").trim().toLowerCase();

  if (!platform) errors.push("platform is required");
  if (!params.accountId || !params.accountId.trim()) errors.push("explicit accountId is required");
  if (!params.mediaUrl || !/^https?:\/\//i.test(params.mediaUrl.trim())) {
    errors.push("valid http(s) mediaUrl is required");
  }
  if (platform === "instagram" && (params.caption || "").length > 2200) {
    errors.push("Instagram caption exceeds 2200 characters");
  }
  if (platform === "facebook" && (params.caption || "").length > 63206) {
    errors.push("Facebook caption exceeds 63206 characters");
  }

  return { ok: errors.length === 0, errors };
}

export async function persistContainerBeforePublish(params: {
  persistFn: (containerId: string) => Promise<void>;
  containerId: string;
}): Promise<string> {
  const cleanId = params.containerId.trim();
  if (!cleanId) {
    throw new Error("Cannot persist empty Meta container ID");
  }
  await params.persistFn(cleanId);
  return cleanId;
}

export async function pollMetaContainerStatus(params: {
  containerId: string;
  accessToken: string;
  maxAttempts?: number;
  intervalMs?: number;
  fetcher?: typeof fetch;
}): Promise<{ ready: boolean; statusCode: string }> {
  const fetcher = params.fetcher ?? fetch;
  const maxAttempts = params.maxAttempts ?? 12;
  const intervalMs = params.intervalMs ?? 2500;
  const baseUrl = getMetaGraphBaseUrl();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const url = `${baseUrl}/${encodeURIComponent(params.containerId)}?fields=status_code&access_token=${encodeURIComponent(params.accessToken)}`;
    const res = await fetcher(url, { method: "GET", cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    const statusCode = String(data?.status_code || data?.status || "").toUpperCase();

    if (statusCode === "FINISHED" || statusCode === "PUBLISHED" || statusCode === "READY") {
      return { ready: true, statusCode };
    }
    if (statusCode === "ERROR" || statusCode === "EXPIRED") {
      return { ready: false, statusCode };
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  return { ready: false, statusCode: "TIMEOUT" };
}

export async function streamMediaToMetaUpload(params: {
  uploadUrl: string;
  mediaUrl: string;
  accessToken: string;
  fetcher?: typeof fetch;
}): Promise<Response> {
  const fetcher = params.fetcher ?? fetch;
  const sourceRes = await fetcher(params.mediaUrl, { cache: "no-store" });
  if (!sourceRes.ok || !sourceRes.body) {
    throw new Error(`Failed to open media stream (${sourceRes.status})`);
  }

  return fetcher(params.uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
    },
    body: sourceRes.body as BodyInit,
    // @ts-expect-error duplex required for streaming request bodies in Node fetch
    duplex: "half",
  });
}

export async function refreshMetaTokenDailyIfNeeded(params: {
  accountId: string;
  accessToken: string;
  expiresAtIso?: string | null;
  now?: Date;
  fetcher?: typeof fetch;
  markNeedsReauth?: (accountId: string, reason: string) => Promise<void>;
  persistRefreshedToken?: (accountId: string, nextToken: string, expiresInSec: number) => Promise<void>;
}): Promise<{ refreshed: boolean; needsReauth: boolean }> {
  const nowMs = (params.now ?? new Date()).getTime();
  const expiresMs = params.expiresAtIso ? Date.parse(params.expiresAtIso) : Number.NaN;
  const within24h = Number.isNaN(expiresMs) || expiresMs - nowMs <= 24 * 60 * 60 * 1000;

  if (!within24h) {
    return { refreshed: false, needsReauth: false };
  }

  const fetcher = params.fetcher ?? fetch;
  const url = `${getMetaGraphBaseUrl()}/oauth/access_token?grant_type=fb_exchange_token&fb_exchange_token=${encodeURIComponent(params.accessToken)}`;

  try {
    const res = await fetcher(url, { method: "GET", cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.access_token) {
      if (params.markNeedsReauth) {
        await params.markNeedsReauth(params.accountId, json?.error?.message || "token_refresh_failed");
      }
      return { refreshed: false, needsReauth: true };
    }

    if (params.persistRefreshedToken) {
      await params.persistRefreshedToken(
        params.accountId,
        String(json.access_token),
        Number(json.expires_in || 60 * 24 * 3600)
      );
    }
    return { refreshed: true, needsReauth: false };
  } catch (err) {
    if (params.markNeedsReauth) {
      await params.markNeedsReauth(params.accountId, err instanceof Error ? err.message : "refresh_error");
    }
    return { refreshed: false, needsReauth: true };
  }
}