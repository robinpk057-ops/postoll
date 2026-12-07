import { describe, expect, it } from "vitest";
import {
  buildAutoCaptionPrompt,
  cleanHashtags,
  composeCaption,
  parseAutoCaptionResponse,
} from "../lib/content/autoCaption";

describe("cleanHashtags", () => {
  it("lowercases, strips symbols, dedupes and caps at 5", () => {
    const out = cleanHashtags(["#Summer", "summer", "Beach Day!", "#Fun_Time", "a", "b", "c", "d"]);
    expect(out).toEqual(["summer", "beachday", "fun_time", "a", "b"]);
  });
  it("accepts a string and ignores junk", () => {
    expect(cleanHashtags("#One, #two  three")).toEqual(["one", "two", "three"]);
    expect(cleanHashtags(null)).toEqual([]);
  });
});

describe("parseAutoCaptionResponse", () => {
  it("parses fenced JSON and tidies the caption", () => {
    const raw = '```json\n{"caption":"\\"Fresh drop today! #new\\"","hashtags":["#New","Style","style","OOTD","fashion","extra"]}\n```';
    expect(parseAutoCaptionResponse(raw)).toEqual({
      caption: "Fresh drop today!",
      hashtags: ["new", "style", "ootd", "fashion", "extra"],
    });
  });
  it("returns null for empty or broken replies", () => {
    expect(parseAutoCaptionResponse("")).toBeNull();
    expect(parseAutoCaptionResponse("not json")).toBeNull();
    expect(parseAutoCaptionResponse('{"caption":"  ","hashtags":["a"]}')).toBeNull();
  });
});

describe("composeCaption", () => {
  it("puts the permanent line first", () => {
    expect(composeCaption("Follow @shop", "Fresh cookies today.")).toBe("Follow @shop\n\nFresh cookies today.");
  });
  it("works with only one part", () => {
    expect(composeCaption("", "Just caption")).toBe("Just caption");
    expect(composeCaption("  Follow @shop ", "")).toBe("Follow @shop");
    expect(composeCaption(null, null)).toBe("");
  });
});

describe("buildAutoCaptionPrompt", () => {
  it("includes recent captions and the 5-hashtag rule", () => {
    const p = buildAutoCaptionPrompt("A cookie shop", ["Old caption one", "Old caption two"]);
    expect(p).toContain("Old caption two");
    expect(p).toContain("exactly 5");
  });
});
