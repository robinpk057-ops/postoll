import { describe, expect, it } from "vitest";
import { runPipeline, type Part, type Stages, type StageResult } from "../lib/video-studio/chaar/pipeline";
import { SECTIONS, type Scores } from "../lib/video-studio/chaar/score";

const all = (n: number): Scores => Object.fromEntries(SECTIONS.map((s) => [s.id, n])) as Scores;
const good: StageResult = { scores: all(100), hardFails: [], reasons: [] };
const opts = { kind: "motion" as const, videoBudgetCents: 1000, retryCostCents: 40 };

function stages(over: Partial<Stages<string, string, string, string>> = {}): Stages<string, string, string, string> {
  return {
    research: async () => "facts",
    writePlan: async () => "plan",
    checkPlan: async () => good,
    buildParts: async () => [{ id: "s1", hasFallbackCard: true }, { id: "s2", hasFallbackCard: true }],
    checkPart: async () => ({ pass: true }),
    repairPart: async (p) => ({ part: p }),
    assemble: async () => "video",
    checkFinal: async () => ({ a: good, b: good }),
    fallback: async () => "fallback-video",
    ...over,
  };
}

describe("chaar pipeline", () => {
  it("approves a video only when every stage passes", async () => {
    const r = await runPipeline(stages(), "brief", "v1", opts);
    expect(r.status).toBe("approved");
    expect(r.video).toBe("video");
    expect(r.failures).toEqual([]);
  });

  it("rewrites a weak plan before anything is built", async () => {
    let built = 0;
    let tries = 0;
    const r = await runPipeline(
      stages({
        checkPlan: async () => (++tries < 2 ? { scores: { ...all(100), hook: 50 }, hardFails: [], reasons: ["hook_weak"] } : good),
        buildParts: async () => { built++; return [{ id: "s1", hasFallbackCard: true }]; },
      }),
      "brief", "v2", opts,
    );
    expect(r.status).toBe("approved");
    expect(tries).toBe(2);
    expect(built).toBe(1);
    expect(r.failures[0].reason).toBe("hook_weak");
    expect(r.failures[0].fixed).toBe(true);
  });

  it("stops with plan_failed when the plan never passes, and builds nothing", async () => {
    let built = 0;
    const r = await runPipeline(
      stages({
        checkPlan: async () => ({ scores: all(100), hardFails: ["wrong_fact"], reasons: ["fact_wrong"] }),
        buildParts: async () => { built++; return []; },
      }),
      "brief", "v3", opts,
    );
    expect(r.status).toBe("plan_failed");
    expect(built).toBe(0);
  });

  it("repairs a weak part cheapest first and records it as fixed", async () => {
    const steps: string[] = [];
    let checks = 0;
    const r = await runPipeline(
      stages({
        checkPart: async (p: Part) => (p.id === "s1" && ++checks === 1 ? { pass: false, reason: "visual_glitch", editCanFix: true } : { pass: true }),
        repairPart: async (p, step) => { steps.push(step); return { part: p }; },
      }),
      "brief", "v4", opts,
    );
    expect(r.status).toBe("approved");
    expect(steps).toEqual(["edit_fix"]);
    expect(r.failures[0]).toMatchObject({ reason: "visual_glitch", repair: "edit_fix", fixed: true });
  });

  it("uses the motion-only copy when repairs run out", async () => {
    const r = await runPipeline(
      stages({
        buildParts: async () => [{ id: "s1", hasFallbackCard: false }],
        checkPart: async () => ({ pass: false, reason: "visual_glitch" }),
        repairPart: async (p) => ({ part: p, costCents: 40 }),
      }),
      "brief", "v5", opts,
    );
    expect(r.status).toBe("replaced_by_fallback");
    expect(r.video).toBe("fallback-video");
  });

  it("never loops forever on a part that cannot be fixed", async () => {
    let calls = 0;
    const r = await runPipeline(
      stages({
        buildParts: async () => [{ id: "s1", hasFallbackCard: true }],
        checkPart: async () => { calls++; return { pass: false, reason: "visual_glitch", editCanFix: true }; },
      }),
      "brief", "v6", opts,
    );
    expect(calls).toBeLessThanOrEqual(5);
    expect(r.status).toBe("replaced_by_fallback");
  });

  it("rejects a final video that fails, and sends judge disagreement to a person", async () => {
    const weak = { scores: { ...all(100), voice: 60 }, hardFails: [], reasons: ["voice_flat" as const] };
    const r1 = await runPipeline(stages({ checkFinal: async () => ({ a: weak, b: weak }) }), "b", "v7", opts);
    expect(r1.status).toBe("rejected");
    expect(r1.failures.some((f) => f.reason === "voice_flat")).toBe(true);

    const r2 = await runPipeline(stages({ checkFinal: async () => ({ a: good, b: { ...good, scores: { ...all(100), hook: 70 } } }) }), "b", "v8", opts);
    expect(r2.status).toBe("needs_review");
  });
});
