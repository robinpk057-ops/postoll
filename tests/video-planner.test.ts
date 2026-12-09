import { describe, expect, it, vi } from "vitest";
import { planVideo, NO_TEXT_SUFFIX, type PlanRequest, type WrittenScript } from "../lib/video-studio/planner";
import { lockFacts } from "../lib/video-studio/locked-facts";

const facts = lockFacts([
  { kind: "name", value: "Spice Garden" },
  { kind: "phone", value: "+91 98765 43210" },
]);

const req: PlanRequest = {
  idea: "Show our biryani and invite people to visit",
  style: "story-brand",
  tier: "default",
  totalSeconds: 20,
  voiceMode: "none",
  facts,
  referenceImages: 2,
};

const good: WrittenScript = {
  title: "Biryani at Spice Garden",
  caption: "Hot biryani, made fresh. Spice Garden.",
  shots: [
    { prompt: "Steam rising from a plate of biryani on a wooden table", seconds: 10, overlayText: "Spice Garden" },
    { prompt: "A cook garnishing the biryani with fresh coriander", seconds: 10 },
  ],
};

describe("planVideo", () => {
  it("returns a checked plan with cost and credits, and adds the no-text rule to prompts", async () => {
    const r = await planVideo(req, { writeScript: async () => good });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.estimateUsd).toBeGreaterThan(0);
      expect(r.credits).toBeGreaterThan(0);
      expect(r.script.shots[0].prompt.endsWith(NO_TEXT_SUFFIX)).toBe(true);
      expect(r.reworked).toBe(false);
    }
  });
  it("rewrites once when the brand name is misspelt, then passes", async () => {
    const bad = { ...good, caption: "Visit Spise Garden today" };
    const writer = vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
    const r = await planVideo(req, { writeScript: writer });
    expect(writer).toHaveBeenCalledTimes(2);
    expect(r.ok && r.reworked).toBe(true);
  });
  it("blocks if the brand name is still wrong after the rewrite", async () => {
    const bad = { ...good, caption: "Visit Spise Garden today" };
    const r = await planVideo(req, { writeScript: async () => bad });
    expect(r).toMatchObject({ ok: false, reason: "facts" });
  });
  it("blocks unsafe scripts", async () => {
    const unsafe = { ...good, shots: [{ prompt: "Spider-Man eating biryani", seconds: 20 }] };
    const r = await planVideo(req, { writeScript: async () => unsafe });
    expect(r).toMatchObject({ ok: false, reason: "safety" });
  });
  it("rejects an empty idea and a bad length without calling the writer", async () => {
    const writer = vi.fn();
    expect(await planVideo({ ...req, idea: "  " }, { writeScript: writer })).toMatchObject({ ok: false, reason: "bad_input" });
    expect(await planVideo({ ...req, totalSeconds: 90 }, { writeScript: writer })).toMatchObject({ ok: false, reason: "bad_input" });
    expect(writer).not.toHaveBeenCalled();
  });
  it("blocks a video that would cost more than the per-video cap", async () => {
    const long = { ...good, shots: [{ prompt: "Slow walk through the restaurant", seconds: 45 }] };
    const r = await planVideo({ ...req, totalSeconds: 45, tier: "premium" }, { writeScript: async () => long });
    expect(r).toMatchObject({ ok: false, reason: "too_expensive" });
  });
});
