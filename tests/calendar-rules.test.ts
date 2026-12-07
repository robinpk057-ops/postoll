import { describe, expect, it } from "vitest";
import {
  MAX_MEDIA_BYTES,
  addMinutesHHMM,
  buildFinalCaption,
  checkTarget,
  mediaKindFromName,
  normalizeHashtags,
} from "../lib/calendar/scheduleRules";

describe("mediaKindFromName", () => {
  it("prefers the mime type", () => {
    expect(mediaKindFromName("clip", "video/mp4")).toBe("video");
    expect(mediaKindFromName("pic", "image/png")).toBe("image");
  });
  it("falls back to the extension", () => {
    expect(mediaKindFromName("Reel.MOV")).toBe("video");
    expect(mediaKindFromName("photo.jpeg")).toBe("image");
    expect(mediaKindFromName("mystery.bin")).toBe("unknown");
  });
});

describe("normalizeHashtags", () => {
  it("adds #, strips junk and removes duplicates", () => {
    expect(normalizeHashtags("growth, #Reels  tips #growth !!")).toEqual(["#growth", "#Reels", "#tips"]);
  });
  it("returns an empty list for blank input", () => {
    expect(normalizeHashtags("  , # ")).toEqual([]);
  });
});

describe("buildFinalCaption", () => {
  it("joins caption and hashtags with a blank line", () => {
    expect(buildFinalCaption(" Hello ", ["#a", "#b"])).toBe("Hello\n\n#a #b");
  });
  it("handles either part missing", () => {
    expect(buildFinalCaption("", ["#a"])).toBe("#a");
    expect(buildFinalCaption("Hi", [])).toBe("Hi");
  });
});

describe("checkTarget", () => {
  const base = { mediaKind: "video" as const, sizeBytes: 1000, caption: "hi", hashtagCount: 0 };
  it("blocks images on video-only platforms", () => {
    const r = checkTarget({ ...base, platform: "tiktok", mediaKind: "image" });
    expect(r.errors[0]).toMatch(/only accepts videos/);
    expect(checkTarget({ ...base, platform: "youtube", mediaKind: "image" }).errors).toHaveLength(1);
  });
  it("allows images on Instagram and LinkedIn", () => {
    expect(checkTarget({ ...base, platform: "instagram", mediaKind: "image" }).errors).toEqual([]);
    expect(checkTarget({ ...base, platform: "linkedin", mediaKind: "image" }).errors).toEqual([]);
  });
  it("blocks files over 50 MB", () => {
    const r = checkTarget({ ...base, platform: "instagram", sizeBytes: MAX_MEDIA_BYTES + 1 });
    expect(r.errors[0]).toMatch(/50 MB/);
  });
  it("only warns about long captions and many hashtags", () => {
    const r = checkTarget({ ...base, platform: "instagram", caption: "x".repeat(2300), hashtagCount: 31 });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(2);
  });
  it("unknown media kind is not an error", () => {
    expect(checkTarget({ ...base, platform: "tiktok", mediaKind: "unknown" }).errors).toEqual([]);
  });
});

describe("addMinutesHHMM", () => {
  it("adds minutes and clamps at the end of the day", () => {
    expect(addMinutesHHMM("09:55", 10)).toBe("10:05");
    expect(addMinutesHHMM("23:58", 10)).toBe("23:59");
  });
});
