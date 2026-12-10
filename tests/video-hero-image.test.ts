import { describe, expect, it } from "vitest";
import { heroImagePrompt, heroShotIndexes } from "../lib/video-studio/hero-image";

describe("hero image for the finished dish", () => {
  const shots = [
    { prompt: "Extreme macro of a patty slamming onto a hot flat top." },
    { prompt: "A hand lifts the patty onto the bun." },
    { prompt: "Hero shot of the finished burger on a tray, steam rising. No text, no signs." },
    { prompt: "Final hero hold, push-in on the burger." },
    { prompt: "The finished burger again." },
  ];
  it("starts at the first finished-dish shot, covers at most three shots and never the first", () => {
    expect(heroShotIndexes(shots)).toEqual([2, 3, 4]);
    expect(heroShotIndexes([...shots, { prompt: "One more shot of the burger." }])).toEqual([2, 3, 4]);
  });
  it("skips shots that already use a real photo", () => {
    expect(heroShotIndexes([{ prompt: "a" }, { prompt: "finished burger", referenceIndex: 0 }, { prompt: "hero burger" }])).toEqual([2]);
  });
  it("asks for a still photograph with no text", () => {
    const p = heroImagePrompt(shots[2].prompt);
    expect(p).toContain("single still frame");
    expect(p).toContain("Hero shot of the finished burger");
    expect(p.toLowerCase()).toContain("no text, no logos");
    expect(p).not.toContain("No text, no signs.");
  });
});
