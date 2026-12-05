import { describe, it, expect } from "vitest";
import { extractExternalPostId } from "../lib/scheduler/postResult";

describe("extractExternalPostId", () => {
  it("reads each platform's id shape", () => {
    expect(extractExternalPostId("facebook", { postId: "123_456" })).toBe("123_456");
    expect(extractExternalPostId("instagram", { publication: { media_id: "178" } })).toBe("178");
    expect(extractExternalPostId("linkedin", { publication: { post_urn: "urn:li:share:1" } })).toBe("urn:li:share:1");
    expect(extractExternalPostId("youtube", { publication: { video_id: "abc" } })).toBe("abc");
    expect(extractExternalPostId("tiktok", { publishId: "v_pub_1" })).toBe("v_pub_1");
  });
  it("returns null for missing, empty or unknown shapes and never throws", () => {
    expect(extractExternalPostId("facebook", { postId: null })).toBeNull();
    expect(extractExternalPostId("instagram", { publication: { media_id: "  " } })).toBeNull();
    expect(extractExternalPostId("instagram", null)).toBeNull();
    expect(extractExternalPostId("instagram", "x")).toBeNull();
    expect(extractExternalPostId("myspace", { postId: "1" })).toBeNull();
  });
  it("is case-insensitive on platform", () => {
    expect(extractExternalPostId("Facebook", { postId: "9" })).toBe("9");
  });
});
