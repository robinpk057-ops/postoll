import { describe, expect, it } from "vitest";
import { parseCaptionFromDescription } from "../lib/content/captionFromDescription";

describe("parseCaptionFromDescription", () => {
  it("returns nulls for empty input", () => {
    expect(parseCaptionFromDescription("")).toEqual({ caption: null, title: null, hashtags: [] });
    expect(parseCaptionFromDescription(null)).toEqual({ caption: null, title: null, hashtags: [] });
    expect(parseCaptionFromDescription("   ")).toEqual({ caption: null, title: null, hashtags: [] });
  });

  it("splits caption and hashtags", () => {
    const out = parseCaptionFromDescription("RedBull #redbull");
    expect(out.caption).toBe("RedBull");
    expect(out.title).toBe("RedBull");
    expect(out.hashtags).toEqual(["#redbull"]);
  });

  it("de-duplicates hashtags case-insensitively and keeps order", () => {
    const out = parseCaptionFromDescription("Energy boost\n\n#Fun #fun #sport");
    expect(out.hashtags).toEqual(["#Fun", "#sport"]);
    expect(out.caption).toBe("Energy boost");
  });

  it("keeps hashtag-only text as the caption", () => {
    const out = parseCaptionFromDescription("#a #b");
    expect(out.caption).toBe("#a #b");
    expect(out.hashtags).toEqual(["#a", "#b"]);
  });

  it("supports non-Latin text and limits the title length", () => {
    const long = "x".repeat(200);
    const out = parseCaptionFromDescription(`${long} #टैग`);
    expect(out.title?.length).toBe(90);
    expect(out.hashtags).toEqual(["#टैग"]);
  });
});
