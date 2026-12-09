import { describe, expect, it } from "vitest";
import { assetBrief, chooseAssetsForVideo, pickLeastUsed, type BrandAsset } from "../lib/video-studio/brand-kit";

const a = (id: string, kind: BrandAsset["kind"], label: string | null, used = 0, last: string | null = null): BrandAsset => ({
  id, kind, label, url: `https://store/${id}.jpg`, times_used: used, last_used_at: last,
});

describe("brand kit rotation", () => {
  it("picks the least used dish, then the longest unused", () => {
    const assets = [a("d1", "dish", "Chicken Biryani", 2), a("d2", "dish", "Mutton Biryani", 1, "2026-12-08T10:00:00Z"), a("d3", "dish", "Veg Biryani", 1, "2026-12-01T10:00:00Z")];
    expect(pickLeastUsed(assets, ["dish"])?.id).toBe("d3");
  });
  it("never-used dishes come before used ones", () => {
    const assets = [a("d1", "dish", "A", 1, "2026-12-01T00:00:00Z"), a("d2", "dish", "B", 0)];
    expect(pickLeastUsed(assets, ["dish"])?.id).toBe("d2");
  });
  it("gives the same answer every time for the same input", () => {
    const assets = [a("d2", "dish", "B"), a("d1", "dish", "A")];
    expect(pickLeastUsed(assets, ["dish"])?.id).toBe("d1");
    expect(pickLeastUsed([...assets].reverse(), ["dish"])?.id).toBe("d1");
  });
  it("chooses one featured dish, one outside photo and one inside photo", () => {
    const v = chooseAssetsForVideo([a("d1", "dish", "Chicken Biryani"), a("e1", "exterior", null), a("i1", "interior", null, 3), a("l1", "logo", null)]);
    expect(v.feature?.id).toBe("d1");
    expect(v.place?.id).toBe("e1");
    expect(v.inside?.id).toBe("i1");
  });
  it("returns nulls when the kit has no matching photos", () => {
    expect(chooseAssetsForVideo([a("l1", "logo", null)])).toEqual({ feature: null, place: null, inside: null });
  });
  it("briefs the writer with the user's exact dish name", () => {
    const v = chooseAssetsForVideo([a("d1", "dish", "Chicken Biryani"), a("e1", "exterior", null)]);
    const brief = assetBrief(v);
    expect(brief).toContain("Chicken Biryani");
    expect(brief).toContain("referenceIndex 1");
  });
  it("tells the writer what each place photo shows", () => {
    const brief = assetBrief(chooseAssetsForVideo([a("e1", "exterior", "shop front with customers"), a("i1", "interior", "behind the counter, the tea maker at work")]));
    expect(brief).toContain("Photo 0: Outside of the place: shop front with customers");
    expect(brief).toContain("Photo 1: Inside the place: behind the counter, the tea maker at work");
  });
});
