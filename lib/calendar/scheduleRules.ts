// Pure rules for the Calendar schedule form. No React, no network.

export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

export type MediaKind = "video" | "image" | "unknown";

const VIDEO_EXT = /\.(mp4|mov|webm|m4v|ogg)(\?|$)/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic)(\?|$)/i;

export function mediaKindFromName(name: string, mime?: string | null): MediaKind {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("image/")) return "image";
  if (VIDEO_EXT.test(name || "")) return "video";
  if (IMAGE_EXT.test(name || "")) return "image";
  return "unknown";
}

export function mediaKindFromUrl(url: string | null | undefined): MediaKind {
  return mediaKindFromName(url || "");
}

export type PlatformRule = {
  label: string;
  videoOnly: boolean;
  /** Soft limit: longer text may be cut off or rejected by the platform. */
  captionMax: number | null;
  hashtagMax: number | null;
};

export const PLATFORM_RULES: Record<string, PlatformRule> = {
  instagram: { label: "Instagram", videoOnly: false, captionMax: 2200, hashtagMax: 30 },
  facebook: { label: "Facebook", videoOnly: false, captionMax: null, hashtagMax: null },
  youtube: { label: "YouTube", videoOnly: true, captionMax: 5000, hashtagMax: null },
  tiktok: { label: "TikTok", videoOnly: true, captionMax: 2200, hashtagMax: null },
  linkedin: { label: "LinkedIn", videoOnly: false, captionMax: 3000, hashtagMax: null },
};

export function ruleFor(platform: string): PlatformRule {
  const key = (platform || "").toLowerCase();
  return (
    PLATFORM_RULES[key] ?? {
      label: platform || "Account",
      videoOnly: false,
      captionMax: null,
      hashtagMax: null,
    }
  );
}

/** "growth, Reels  #tips" -> ["#growth", "#Reels", "#tips"] (deduplicated, case-insensitive). */
export function normalizeHashtags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (raw || "").split(/[\s,]+/)) {
    const word = part.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (!word) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${word}`);
  }
  return out;
}

export function buildFinalCaption(caption: string, hashtags: string[]): string {
  return [(caption || "").trim(), hashtags.join(" ")].filter(Boolean).join("\n\n");
}

export type TargetCheckInput = {
  platform: string;
  mediaKind: MediaKind;
  sizeBytes: number | null;
  caption: string;
  hashtagCount: number;
};

export type TargetCheck = { errors: string[]; warnings: string[] };

export function checkTarget(input: TargetCheckInput): TargetCheck {
  const rule = ruleFor(input.platform);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (rule.videoOnly && input.mediaKind === "image") {
    errors.push(`${rule.label} only accepts videos. Choose a video for this account.`);
  }
  if (input.sizeBytes !== null && input.sizeBytes > MAX_MEDIA_BYTES) {
    errors.push("This file is over 50 MB. Choose a smaller or shorter file.");
  }
  if (rule.captionMax !== null && input.caption.length > rule.captionMax) {
    warnings.push(
      `Caption is ${input.caption.length} characters; ${rule.label} allows about ${rule.captionMax}. It may be cut off or rejected.`
    );
  }
  if (rule.hashtagMax !== null && input.hashtagCount > rule.hashtagMax) {
    warnings.push(`${rule.label} allows about ${rule.hashtagMax} hashtags; you have ${input.hashtagCount}.`);
  }
  return { errors, warnings };
}

/** Add minutes to "HH:MM"; clamps to 23:59 so it never rolls into tomorrow. */
export function addMinutesHHMM(hhmm: string, minutes: number): string {
  const [h, m] = (hhmm || "00:00").split(":").map((n) => Number(n) || 0);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
