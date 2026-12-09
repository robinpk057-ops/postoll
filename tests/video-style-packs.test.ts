import { describe, expect, it } from "vitest";
import { accentFor, pickStylePack, STYLE_PACKS } from "../lib/video-studio/style-packs";
import { buildAss, buildEndCardAss } from "../lib/video-studio/edit-plan";

describe("style packs", () => {
  it("picks a warm food look for a restaurant idea even with the generic story style", () => {
    expect(pickStylePack("story-brand", "A promo for our family restaurant biryani").id).toBe("food");
  });
  it("picks tech for a software launch and fitness for a gym", () => {
    expect(pickStylePack("story-brand", "Launch video for our new SaaS app").id).toBe("tech");
    expect(pickStylePack("story-brand", "Morning workout at our gym").id).toBe("fitness");
  });
  it("uses an exact pack name when given", () => {
    expect(pickStylePack("luxury", "anything").id).toBe("luxury");
  });
  it("falls back to the default pack when nothing matches", () => {
    expect(pickStylePack("story-brand", "A story about a journey").id).toBe("default");
  });
  it("uses the brand colour only when it is readable on dark backgrounds", () => {
    expect(accentFor(STYLE_PACKS.food, "e11d48")).toBe("E11D48");
    expect(accentFor(STYLE_PACKS.food, "1a1a2e")).toBe(STYLE_PACKS.food.accent);
    expect(accentFor(STYLE_PACKS.food, "not-a-colour")).toBe(STYLE_PACKS.food.accent);
  });
  it("turns the accent into the headline, caption and end-card colour", () => {
    const base = { width: 1080, height: 1920, fps: 30, clips: [{ path: "a.mp4", inSec: 0, outSec: 4, hasAudio: false }] };
    const ass = buildAss({ ...base, theme: { accent: "FFB020" }, headlines: [{ atSec: 0, durSec: 2, parts: [{ text: "Hot", accent: true }] }] });
    expect(ass).toContain("&H20B0FF&"); // FFB020 as BGR
    const card = buildEndCardAss({ lines: ["Spice Garden"], seconds: 2.5, accent: "FFB020" }, 1080, 1920);
    expect(card).toContain("&H0020B0FF");
  });
});
