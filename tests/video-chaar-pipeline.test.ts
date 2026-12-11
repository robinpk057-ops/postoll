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

import { buildPlanJudgePrompt, parseJudgeAnswer } from "../lib/video-studio/chaar/judges";

describe("chaar judges", () => {
  const plan = {
    language: "hi", languageName: "Hindi", idea: "3 tips for first-time home buyers", totalSeconds: 20,
    scenes: [{ seconds: 5, say: "नमस्ते", heading: "घर खरीदें", visual: "a small house" }],
  };

  it("builds a prompt with the script, the rules and the answer shape", () => {
    const p = buildPlanJudgePrompt({ ...plan, lockedFacts: ["30% off"] });
    expect(p.user).toContain("नमस्ते");
    expect(p.user).toContain("Locked facts");
    expect(p.user).toContain("wrong_fact");
    expect(p.user).toContain("hook_weak");
    expect(p.system).toContain("strictly");
  });

  it("reads a good answer and drops what it does not know", () => {
    const r = parseJudgeAnswer('text {"scores":{"hook":71,"facts":120,"bogus":50,"script":"x"},"hard_fails":["wrong_fact","nope"],"reasons":["hook_weak","made_up"],"notes":"generic start"} end');
    expect(r).not.toBeNull();
    expect(r!.scores).toEqual({ hook: 71, facts: 100 });
    expect(r!.hardFails).toEqual(["wrong_fact"]);
    expect(r!.reasons).toEqual(["hook_weak"]);
    expect(r!.note).toBe("generic start");
  });

  it("returns null for rubbish", () => {
    expect(parseJudgeAnswer("no json here")).toBeNull();
    expect(parseJudgeAnswer("{bad json}")).toBeNull();
    expect(parseJudgeAnswer('{"scores":{}}')).toBeNull();
  });
});

import { buildMotionPrompt } from "../lib/video-studio/motion/writer";

describe("research facts in prompts", () => {
  it("the writer may only use researched facts, and says so when there are none", () => {
    const withFacts = buildMotionPrompt({ idea: "x", language: "hi", languageName: "Hindi", totalSeconds: 20, researchFacts: ["RERA registration can be checked on the state RERA website"] });
    expect(withFacts.user).toContain("RERA registration");
    expect(withFacts.user).toContain("ONLY from this list");
    const none = buildMotionPrompt({ idea: "x", language: "hi", languageName: "Hindi", totalSeconds: 20 });
    expect(none.user).toContain("no numbers");
  });

  it("the judge is told which facts were researched", () => {
    const plan = { language: "hi", languageName: "Hindi", idea: "x", totalSeconds: 20, researchFacts: ["Fact A"], scenes: [{ seconds: 5, say: "a" }] };
    expect(buildPlanJudgePrompt(plan).user).toContain("Fact A");
    expect(buildPlanJudgePrompt({ ...plan, researchFacts: undefined }).user).toContain("unverified");
  });
});

import { buildHookCandidatesPrompt, buildHookJudgePrompt, parseHookCandidates, parseHookScores } from "../lib/video-studio/chaar/judges";

describe("hook step", () => {
  it("asks for six different openings built only on researched facts", () => {
    const p = buildHookCandidatesPrompt({ languageName: "Hindi", idea: "x", researchFacts: ["Fact A"], current: "old hook" });
    expect(p.system).toContain("6 hooks");
    expect(p.system).toContain("Never invent");
    expect(p.user).toContain("Fact A");
    expect(p.user).toContain("old hook");
  });

  it("reads hook options and scores, and rejects broken answers", () => {
    const c = parseHookCandidates('[{"say":"One mistake, years of regret","heading":"Careful"},{"say":""},{"nope":1}]');
    expect(c).toEqual([{ say: "One mistake, years of regret", heading: "Careful", kicker: undefined }]);
    expect(parseHookCandidates("nothing")).toEqual([]);
    expect(parseHookScores('{"scores":[80,95,120]}', 3)).toEqual([80, 95, 100]);
    expect(parseHookScores('{"scores":[80]}', 3)).toBeNull();
    expect(parseHookScores("bad", 2)).toBeNull();
  });

  it("lists every option for the judge", () => {
    const p = buildHookJudgePrompt({ languageName: "Hindi", idea: "x", candidates: [{ say: "A" }, { say: "B" }] });
    expect(p.user).toContain("Hook 1: A");
    expect(p.user).toContain("Hook 2: B");
  });
});
