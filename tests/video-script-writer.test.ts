import { describe, expect, it } from "vitest";
import { buildPrompt, createScriptWriter, parseScript } from "../lib/video-studio/script-writer";
import { lockFacts } from "../lib/video-studio/locked-facts";
import type { PlanRequest } from "../lib/video-studio/planner";

const req: PlanRequest = {
  idea: "Biryani promo", style: "story-brand", tier: "default", totalSeconds: 20, voiceMode: "none",
  facts: lockFacts([{ kind: "name", value: "Spice Garden" }, { kind: "phone", value: "+91 98765 43210" }]),
  referenceImages: 2,
};
const json = (o: unknown) => "Here you go:\n```json\n" + JSON.stringify(o) + "\n```";

describe("script writer", () => {
  it("tells the model real photos are only starting frames, and people must start from a place photo", () => {
    const p = buildPrompt(req);
    expect(p.system).toContain("only starting frames");
    expect(p.system).toContain("EVERY shot that shows a person must start from a place photo");
    expect(p.system).not.toContain('"motion"?');
  });
  it("puts the locked facts verbatim in the prompt", () => {
    const p = buildPrompt(req);
    expect(p.user).toContain("name: Spice Garden");
    expect(p.user).toContain("phone: +91 98765 43210");
    expect(p.system).toContain("letter for letter");
  });
  it("parses JSON inside text and makes shot lengths add up to the total", () => {
    const s = parseScript(json({ title: "T", caption: "C", shots: [{ prompt: "a", seconds: 6 }, { prompt: "b", seconds: 6 }] }), req);
    expect(s.shots.reduce((a, x) => a + x.seconds, 0)).toBe(20);
    expect(s.shots.every((x) => x.seconds >= 4 && x.seconds <= 10)).toBe(true);
  });
  it("keeps a valid referenceIndex and drops an invalid one", () => {
    const s = parseScript(json({ title: "T", caption: "C", shots: [{ prompt: "a", seconds: 10, referenceIndex: 1 }, { prompt: "b", seconds: 10, referenceIndex: 5 }] }), req);
    expect(s.shots[0].referenceIndex).toBe(1);
    expect(s.shots[1].referenceIndex).toBeUndefined();
  });
  it("ignores a motion field: photos are never shown as stills", () => {
    const s = parseScript(json({ title: "T", caption: "C", shots: [{ prompt: "a", seconds: 10, referenceIndex: 0, motion: "photo" }, { prompt: "b", seconds: 10 }] }), req);
    expect(s.shots[0].referenceIndex).toBe(0);
    expect(s.shots[0].motion).toBeUndefined();
  });
  it("rejects output with no shots or no JSON", () => {
    expect(() => parseScript("sorry", req)).toThrow();
    expect(() => parseScript(json({ title: "T", shots: [] }), req)).toThrow();
  });
  it("throws if the shots cannot be made to fit the length", () => {
    expect(() => parseScript(json({ title: "T", caption: "C", shots: [{ prompt: "a", seconds: 10 }] }), req)).toThrow();
  });
  it("sends the feedback to the model on a rewrite", async () => {
    let seen = "";
    const w = createScriptWriter(async (p) => { seen = p.user; return json({ title: "T", caption: "C", shots: [{ prompt: "a", seconds: 10 }, { prompt: "b", seconds: 10 }] }); });
    await w(req, ['"Spise Garden" is not exactly "Spice Garden"']);
    expect(seen).toContain("Spise Garden");
  });
});
