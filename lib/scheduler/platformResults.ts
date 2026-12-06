import { isReauthErrorMessage } from "./authErrors";

export type PlatformResultStatus = "posted" | "failed" | "skipped";
/** user = the user can fix it; system = our side, the user should just wait. */
export type PlatformResultCategory = "user" | "system" | null;

export type PlatformResult = {
  platform: string;
  account_id: string | null;
  status: PlatformResultStatus;
  category: PlatformResultCategory;
  code: string | null;
  /** Plain-language text shown to the user. */
  message: string | null;
  /** What the user should do next. */
  action: string | null;
  external_post_id: string | null;
  /** Raw error, for support / Chaar. Not shown by default. */
  detail: string | null;
};

type Classified = Pick<PlatformResult, "category" | "code" | "message" | "action">;

const NAMES: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
};
export const platformLabel = (p: string) => NAMES[(p || "").toLowerCase()] ?? p;

export function classifyPublishError(platform: string, rawError: string): Classified {
  const name = platformLabel(platform);
  const e = rawError || "";

  if (/missing explicit account/i.test(e)) {
    return {
      category: "user",
      code: "account_not_linked",
      message: `This workflow is not linked to a ${name} account.`,
      action: "Open the workflow and pick the account again, or reconnect it on the Accounts page.",
    };
  }
  if (isReauthErrorMessage(e)) {
    return {
      category: "user",
      code: "login_expired",
      message: `Your ${name} login has expired or was revoked.`,
      action: `Reconnect ${name} on the Accounts page. Your post stays queued.`,
    };
  }
  if (/image|\.png|\.jpe?g|image\//i.test(e) && /(video|mp4|only)/i.test(e)) {
    return {
      category: "user",
      code: "video_required",
      message: `${name} only accepts videos, and this post is an image.`,
      action: "Upload a video for this platform, or remove it from the workflow.",
    };
  }
  if (/too large|file size|exceeds|50 ?mb|duration|aspect ratio|unsupported (media|format)|invalid (media|video)/i.test(e)) {
    return {
      category: "user",
      code: "media_not_accepted",
      message: `${name} did not accept this file (size, length or format).`,
      action: "Try a shorter or smaller video in MP4 format.",
    };
  }
  if (/permission|scope|not authorized|forbidden|\b403\b|private|unaudited|sandbox/i.test(e)) {
    return {
      category: "user",
      code: "permission_denied",
      message: `${name} refused the post (permissions or account settings).`,
      action: `Reconnect ${name} and accept every permission, then check the account allows posting.`,
    };
  }
  if (/quota|rate limit|too many requests|\b429\b|daily limit|limit exceeded/i.test(e)) {
    return {
      category: "user",
      code: "platform_limit",
      message: `${name} says the daily posting limit has been reached.`,
      action: "Post fewer times per day, or wait until tomorrow.",
    };
  }
  return {
    category: "system",
    code: "system_error",
    message: `Something went wrong on our side while posting to ${name}.`,
    action: "Nothing for you to do. We've been alerted. Please wait, and contact support if it is still not posted in an hour.",
  };
}

export type OutcomeLike = {
  platform: string;
  accountId: string | null;
  ok: boolean;
  error?: string;
  externalPostId?: string | null;
};

export type SkippedLike = { platform: string; account_id: string | null };

export function buildPlatformResults(
  outcomes: OutcomeLike[],
  skipped: SkippedLike[] = []
): PlatformResult[] {
  const results: PlatformResult[] = outcomes.map((o) => {
    if (o.ok) {
      return {
        platform: o.platform,
        account_id: o.accountId,
        status: "posted",
        category: null,
        code: null,
        message: `Posted to ${platformLabel(o.platform)}.`,
        action: null,
        external_post_id: o.externalPostId ?? null,
        detail: null,
      };
    }
    const c = classifyPublishError(o.platform, o.error ?? "");
    return {
      platform: o.platform,
      account_id: o.accountId,
      status: "failed",
      ...c,
      external_post_id: null,
      detail: (o.error ?? "").slice(0, 500) || null,
    };
  });
  for (const s of skipped) {
    const name = platformLabel(s.platform);
    results.push({
      platform: (s.platform || "").toLowerCase(),
      account_id: s.account_id,
      status: "skipped",
      category: "user",
      code: "account_disconnected",
      message: `${name} is disconnected, so it was skipped.`,
      action: `Reconnect ${name} on the Accounts page.`,
      external_post_id: null,
      detail: null,
    });
  }
  return results;
}

/** Thrown when every target failed, so the run row can still carry per-platform results. */
export class PublishBatchError extends Error {
  results: PlatformResult[];
  constructor(message: string, results: PlatformResult[]) {
    super(message);
    this.name = "PublishBatchError";
    this.results = results;
  }
}
