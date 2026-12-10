import { describe, expect, it } from "vitest";
import { pickTrend, textModeFor, TRENDS } from "../lib/video-studio/trends";
import { buildEndCardAss, buildAss } from "../lib/video-studio/edit-plan";
import { parseScript } from "../lib/video-studio/script-writer";

const req = { idea: "x", style: "food", tier: "default" as const, totalSeconds: 8, voiceMode: "none" as const, facts: [], referenceImages: 0 };

describe("trends", () => {
  it("rotates by seed, repeatable, skips recent", () => {
    expect(pickTrend("food", "a").id).toBe(pickTrend("food", "a").id);
    const seen = new Set(Array.from({ length: 40 }, (_, i) => pickTrend("food", "k" + i).id));
    expect(seen.size).toBeGreaterThan(3);
    const t = pickTrend("food", "a");
    expect(pickTrend("food", "a", [t.id]).id).not.toBe(t.id);
  });
  it("a quote in the idea turns text mode none into quote", () => {
    const none = TRENDS.find((t) => t.textMode === "none")!;
    expect(textModeFor(none, "a coffee ad")).toBe("none");
    expect(textModeFor(none, "finish with a coffee quote")).toBe("quote");
  });
  it("animates the brand letters on the end card", () => {
    const ass = buildEndCardAss({ lines: ["Starbucks"], seconds: 2, anim: "letters" }, 1080, 1920);
    expect((ass.match(/fscx125/g) ?? []).length).toBe(9);
  });
  it("draws a luxury headline", () => {
    const ass = buildAss({ width: 1080, height: 1920, fps: 30, clips: [], headlines: [{ atSec: 1, durSec: 2, parts: [{ text: "Every sip" }], lux: true }] });
    expect(ass).toContain(",Lux,");
  });
  it("enforces the text rule and allows 2 s inserts", () => {
    const json = JSON.stringify({ title: "t", caption: "c", shots: [{ prompt: "a", seconds: 4, overlayText: "no" }, { prompt: "b", seconds: 2, overlayText: "no" }, { prompt: "c", seconds: 2, overlayText: "yes" }] });
    expect(parseScript(json, { ...req, textMode: "none" }).shots.some((s) => s.overlayText)).toBe(false);
    const q = parseScript(json, { ...req, textMode: "quote" }).shots;
    expect(q.map((s) => s.overlayText)).toEqual([undefined, undefined, "yes"]);
    expect(q.map((s) => s.seconds)).toEqual([4, 2, 2]);
  });
});

describe("too many scenes", () => {
  it("drops middle scenes instead of failing", () => {
    const shots = Array.from({ length: 5 }, (_, i) => ({ prompt: "p" + i, seconds: 2, overlayText: i === 4 ? "end" : undefined }));
    const out = parseScript(JSON.stringify({ title: "t", caption: "c", shots }), { ...req, totalSeconds: 8, textMode: "quote" });
    expect(out.shots.length).toBe(4);
    expect(out.shots.reduce((a, s) => a + s.seconds, 0)).toBe(8);
    expect(out.shots[3].overlayText).toBe("end");
  });
});

describe("photo reuse", () => {
  it("lets each real photo start only one shot", () => {
    const shots = [0, 0, 1, 0].map((r, i) => ({ prompt: "p" + i, seconds: 2, referenceIndex: r }));
    const out = parseScript(JSON.stringify({ title: "t", caption: "c", shots }), { ...req, totalSeconds: 8, referenceImages: 3 });
    expect(out.shots.map((s) => s.referenceIndex)).toEqual([0, undefined, 1, undefined]);
  });
});

describe("owner quote", () => {
  it("finds the closing line in the idea", async () => {
    const { extractQuote } = await import("../lib/video-studio/trends");
    expect(extractQuote("Scenes... Finish with a coffee quote: Every sip is a small beginning.")).toBe("Every sip is a small beginning");
    expect(extractQuote("Finish with the quote: \"Permission to disappear for thirty minutes.\"")).toBe("Permission to disappear for thirty minutes");
    expect(extractQuote("a coffee ad")).toBeNull();
  });
});
