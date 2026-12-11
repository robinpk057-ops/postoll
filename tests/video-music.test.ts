import { describe, it, expect } from "vitest";
import { MUSIC_STYLES, pickMusicStyle, buildMusicPrompt } from "../lib/video-studio/motion/music";

describe("music director", () => {
  it("has unique style ids", () => {
    expect(new Set(MUSIC_STYLES.map((s) => s.id)).size).toBe(MUSIC_STYLES.length);
  });
  it("matches mood", () => {
    expect(pickMusicStyle({ mood: "calm", language: "en" }).mood).toBe("calm");
  });
  it("gives Arabic videos an Arabic style when the mood has one", () => {
    expect(pickMusicStyle({ mood: "premium", language: "ar" }).languages).toContain("ar");
  });
  it("skips recently used styles", () => {
    const first = pickMusicStyle({ mood: "upbeat", language: "hi" });
    const second = pickMusicStyle({ mood: "upbeat", language: "hi", recent: [first.id] });
    expect(second.id).not.toBe(first.id);
  });
  it("always returns a style, even if everything was used", () => {
    const all = MUSIC_STYLES.map((s) => s.id);
    expect(pickMusicStyle({ mood: "serious", language: "ta", recent: all })).toBeTruthy();
  });
  it("is repeatable for the same seed", () => {
    expect(pickMusicStyle({ mood: "energetic", language: "en", seed: 7 }).id).toBe(pickMusicStyle({ mood: "energetic", language: "en", seed: 7 }).id);
  });
  it("builds a prompt with no vocals and a sensible length", () => {
    const p = buildMusicPrompt(MUSIC_STYLES[0], 60);
    expect(p).toContain("no vocals");
    expect(p).toContain("30 seconds");
  });
});
