import { describe, expect, it } from "vitest";
import { parseMotionPlan, planSeconds, isRtl } from "../lib/video-studio/motion/plan";
import { buildMotionHtml } from "../lib/video-studio/motion/html";
import { buildMotionPrompt, parseMotionAnswer, paceReport, createMotionWriter } from "../lib/video-studio/motion/writer";

const good = {
  palette: "bold",
  scenes: [
    { type: "title", seconds: 3, heading: "Fresh burgers", say: "Fresh burgers this Friday", visual: "a burger on a plate" },
    { type: "offer", seconds: 4, big: "30% OFF", heading: "Double smash", cta: "Order now" },
    { type: "outro", seconds: 3, heading: "See you Friday", brand: "Smash Burger House" },
  ],
};

describe("motion plan", () => {
  it("keeps a good plan and sets language, direction and palette", () => {
    const p = parseMotionPlan(good, "en")!;
    expect(p.scenes).toHaveLength(3);
    expect(p.palette).toBe("bold");
    expect(p.rtl).toBe(false);
    expect(planSeconds(p)).toBe(10);
  });
  it("marks Arabic as right to left", () => {
    expect(isRtl("ar")).toBe(true);
    expect(parseMotionPlan({ ...good, language: "ar" })!.rtl).toBe(true);
  });
  it("drops text in scripts it cannot draw, and drops empty scenes", () => {
    const p = parseMotionPlan({ scenes: [{ type: "title", heading: "東京の味" }, { type: "title", heading: "Hello" }, { type: "outro", brand: "Acme" }] })!;
    expect(p.scenes).toHaveLength(2);
  });
  it("refuses a plan with fewer than two usable scenes", () => {
    expect(parseMotionPlan({ scenes: [{ type: "title", heading: "Only one" }] })).toBeNull();
    expect(parseMotionPlan(null)).toBeNull();
    expect(parseMotionPlan({ scenes: [{ type: "banana", heading: "x" }, { type: "tip", heading: "y" }] })).toBeNull();
  });
  it("keeps the total length inside the allowed range", () => {
    const long = { scenes: Array.from({ length: 8 }, () => ({ type: "tip", seconds: 9, heading: "Tip" })) };
    expect(planSeconds(parseMotionPlan(long)!)).toBeLessThanOrEqual(45);
    const short = { scenes: [{ type: "tip", seconds: 1.5, heading: "A" }, { type: "tip", seconds: 1.5, heading: "B" }] };
    expect(planSeconds(parseMotionPlan(short)!)).toBeGreaterThanOrEqual(6);
  });
  it("ignores a bad accent colour and a bad palette", () => {
    const p = parseMotionPlan({ ...good, palette: "neon", accent: "red" })!;
    expect(p.palette).toBe("warm");
    expect(p.accent).toBeUndefined();
  });
});

describe("motion page", () => {
  it("builds one page with the plan inside and no raw closing script tag from user text", () => {
    const p = parseMotionPlan({ scenes: [{ type: "title", heading: "</script><b>x" }, { type: "outro", brand: "Acme" }] })!;
    const html = buildMotionHtml(p);
    expect(html).toContain("window.setT");
    expect(html.match(/<\/script>/g)!.length).toBe(2);
  });
});

describe("motion writer", () => {
  it("asks for the customer's language and for no invented facts", () => {
    const { system, user } = buildMotionPrompt({ idea: "x", language: "ml", languageName: "Malayalam", totalSeconds: 20, lockedFacts: ["30% off"] });
    expect(system).toContain("Malayalam");
    expect(system).toMatch(/never invent/i);
    expect(user).toContain("30% off");
  });
  it("reads an answer wrapped in other text, and rejects junk", () => {
    const text = `Here you go: ${JSON.stringify(good)} done`;
    expect(parseMotionAnswer(text, "en")!.scenes).toHaveLength(3);
    expect(parseMotionAnswer("nothing", "en")).toBeNull();
    expect(parseMotionAnswer("{ not json }", "en")).toBeNull();
  });
  it("reports spoken pace per scene", () => {
    const p = parseMotionPlan(good, "en")!;
    expect(paceReport(p)[0].words).toBe(4);
  });
  it("never throws when the model call fails", async () => {
    const logs: string[] = [];
    const write = createMotionWriter(async () => { throw new Error("boom"); }, (m) => logs.push(m));
    expect(await write({ idea: "x", language: "en", languageName: "English", totalSeconds: 15 })).toBeNull();
    expect(logs[0]).toContain("boom");
  });
});
