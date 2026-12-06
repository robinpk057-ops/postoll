import { describe, expect, it } from "vitest";
import { buildPlatformResults, classifyPublishError } from "../lib/scheduler/platformResults";

describe("classifyPublishError", () => {
  it("login problems are the user's to fix", () => {
    const r = classifyPublishError("youtube", "YouTube token refresh failed (400) [invalid_grant]: Bad Request");
    expect(r.category).toBe("user");
    expect(r.code).toBe("login_expired");
  });
  it("missing account link is the user's to fix", () => {
    expect(classifyPublishError("youtube", "Missing explicit accountId for platform youtube on content x").code).toBe("account_not_linked");
  });
  it("YouTube image-only content is a user-side video requirement", () => {
    const r = classifyPublishError("youtube", "YouTube video publishing requires a video file, but this content item only has an image.");
    expect(r.category).toBe("user");
    expect(r.code).toBe("video_required");
  });
  it("image on a video-only platform", () => {
    expect(classifyPublishError("tiktok", "TikTok only supports video; image/png rejected").code).toBe("video_required");
  });
  it("unknown errors are our side and tell the user to wait", () => {
    const r = classifyPublishError("instagram", "fetch failed ECONNRESET");
    expect(r.category).toBe("system");
    expect(r.action).toMatch(/wait/i);
  });
});

describe("buildPlatformResults", () => {
  it("mixes posted, failed and skipped", () => {
    const out = buildPlatformResults(
      [
        { platform: "instagram", accountId: "a1", ok: true, externalPostId: "m1" },
        { platform: "youtube", accountId: "a2", ok: false, error: "invalid_grant" },
      ],
      [{ platform: "tiktok", account_id: "a3" }]
    );
    expect(out.map((r) => r.status)).toEqual(["posted", "failed", "skipped"]);
    expect(out[0].external_post_id).toBe("m1");
    expect(out[2].category).toBe("user");
  });
});

describe("real TikTok image message", () => {
  it("is classified as video_required", () => {
    expect(classifyPublishError("tiktok", "TikTok video publishing requires an MP4/MOV/WebM video file, but this content item only has an image (image/png).").code).toBe("video_required");
  });
});
