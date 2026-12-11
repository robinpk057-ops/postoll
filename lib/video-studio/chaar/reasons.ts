// Chaar: reason codes for the failure log. Every fail gets exactly one code,
// so we can count which ones repeat and whether they fall month by month.

import type { SectionId } from "./score.ts";

export const REASON_CODES = [
  "fact_wrong",
  "fact_unsourced",
  "script_weak",
  "script_too_long",
  "no_substance",
  "hook_weak",
  "scene_off_script",
  "visual_glitch",
  "visual_continuity",
  "repeated_footage",
  "text_unreadable",
  "text_wrong_position",
  "caption_out_of_sync",
  "caption_style_poor",
  "voice_wrong_words",
  "voice_flat",
  "audio_clipped",
  "music_too_loud",
  "music_poor",
  "edit_jarring",
  "pacing_slow",
  "brand_off",
  "unsafe",
  "platform_misfit",
  "judges_disagree",
  "other",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/** Which section each reason belongs to. */
export const REASON_SECTION: Record<ReasonCode, SectionId | "review"> = {
  fact_wrong: "facts",
  fact_unsourced: "facts",
  script_weak: "script",
  script_too_long: "script",
  no_substance: "script",
  hook_weak: "hook",
  scene_off_script: "scene_match",
  visual_glitch: "visual",
  visual_continuity: "visual",
  repeated_footage: "visual",
  text_unreadable: "text",
  text_wrong_position: "text",
  caption_out_of_sync: "text",
  caption_style_poor: "text",
  voice_wrong_words: "voice",
  voice_flat: "voice",
  audio_clipped: "voice",
  music_too_loud: "music",
  music_poor: "music",
  edit_jarring: "edits",
  pacing_slow: "pacing",
  brand_off: "brand",
  unsafe: "safety",
  platform_misfit: "platform",
  judges_disagree: "review",
  other: "review",
};

export type FailureRecord = {
  videoId: string;
  partId?: string;
  reason: ReasonCode;
  section: SectionId | "review";
  repair?: string;
  fixed: boolean;
  at: string;
};

export function isReasonCode(v: unknown): v is ReasonCode {
  return typeof v === "string" && (REASON_CODES as readonly string[]).includes(v);
}

export function makeFailure(input: {
  videoId: string;
  partId?: string;
  reason: string;
  repair?: string;
  fixed: boolean;
  now?: Date;
}): FailureRecord {
  const reason: ReasonCode = isReasonCode(input.reason) ? input.reason : "other";
  return {
    videoId: input.videoId,
    partId: input.partId,
    reason,
    section: REASON_SECTION[reason],
    repair: input.repair,
    fixed: input.fixed,
    at: (input.now ?? new Date()).toISOString(),
  };
}

/** How often each reason happened, most frequent first. */
export function countReasons(records: FailureRecord[]): { reason: ReasonCode; count: number }[] {
  const map = new Map<ReasonCode, number>();
  for (const r of records) map.set(r.reason, (map.get(r.reason) ?? 0) + 1);
  return [...map.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}
