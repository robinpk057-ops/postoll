import { describe, expect, it } from "vitest";
import { buildReviewPrompt, parseReview, reviewRows } from "../lib/video-studio/quality-review";

describe("quality review", () => {
  it("builds a sheet no taller than six rows", () => {
    expect(reviewRows(14)).toBe(5);
    expect(reviewRows(60)).toBe(6);
    expect(reviewRows(2)).toBe(1);
  });
  it("names the business and tells the model the end card is intended", () => {
    const p = buildReviewPrompt("Burger King", 14);
    expect(p).toContain("Burger King");
    expect(p).toContain("end card");
    expect(p).toContain("Never ask for a logo");
  });
  it("keeps only clean defects and sets the verdict by the rule", () => {
    const r = parseReview('noise {"verdict":"pass","score":11,"defects":[{"detail":"burger changes","severity":"high","badShot":4,"time":"6-8s","tiles":"13-16","type":"continuity"},{"detail":"","severity":"high"},{"detail":"small caption","severity":"weird"}],"hook":"ok","fixSuggestions":["a",5]} tail', new Date("2026-12-10T00:00:00Z"));
    expect(r.verdict).toBe("fix");
    expect(r.score).toBe(10);
    expect(r.defects).toHaveLength(2);
    expect(r.defects[0].badShot).toBe(4);
    expect(r.defects[1].severity).toBe("low");
    expect(r.fixSuggestions).toEqual(["a"]);
  });
  it("passes a video with only low or one medium defect", () => {
    const r = parseReview('{"verdict":"fix","score":8,"defects":[{"detail":"x","severity":"medium"},{"detail":"y","severity":"low"}]}');
    expect(r.verdict).toBe("pass");
  });
  it("rejects an answer that is not JSON", () => {
    expect(() => parseReview("no json here")).toThrow("review_not_json");
  });
});
