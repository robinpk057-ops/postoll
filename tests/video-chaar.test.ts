import { describe, expect, it } from "vitest";
import {
  SECTIONS,
  judgeVideo,
  mergeJudges,
  raiseMarks,
  raiseOverall,
  startingMarks,
  targetMarks,
  weightedScore,
  type Scores,
} from "../lib/video-studio/chaar/score";
import { nextRepair, repairCapCents } from "../lib/video-studio/chaar/repair";
import { REASON_CODES, REASON_SECTION, countReasons, makeFailure } from "../lib/video-studio/chaar/reasons";

function all(n: number): Scores {
  const s: Scores = {};
  for (const x of SECTIONS) s[x.id] = n;
  return s;
}

describe("chaar score", () => {
  it("weights add up to 100", () => {
    expect(SECTIONS.reduce((a, s) => a + s.weight, 0)).toBe(100);
  });

  it("starting marks are easier than targets, never below 85, strict sections at target", () => {
    const start = startingMarks("motion");
    const target = targetMarks("motion");
    expect(start.script).toBe(90);
    expect(start.facts).toBe(98);
    expect(start.text).toBe(98);
    expect(start.platform).toBe(100);
    expect(start.safety).toBe(100);
    for (const s of SECTIONS) {
      expect(start[s.id]).toBeLessThanOrEqual(target[s.id]);
      expect(start[s.id]).toBeGreaterThanOrEqual(85);
    }
  });

  it("footage gets a lower visual mark than motion graphics", () => {
    expect(targetMarks("footage").visual).toBe(92);
    expect(targetMarks("motion").visual).toBe(96);
  });

  it("a perfect video passes", () => {
    const v = judgeVideo({ scores: all(100), kind: "motion" });
    expect(v.pass).toBe(true);
    expect(v.total).toBe(100);
  });

  it("one section under its mark fails the video even when the total is high", () => {
    const scores = all(100);
    scores.facts = 90;
    const v = judgeVideo({ scores, kind: "motion" });
    expect(v.pass).toBe(false);
    expect(v.failedSections).toEqual(["facts"]);
    expect(v.total).toBeGreaterThan(90);
  });

  it("a hard fail always fails", () => {
    const v = judgeVideo({ scores: all(100), kind: "motion", hardFails: ["wrong_fact"] });
    expect(v.pass).toBe(false);
  });

  it("a missing section fails", () => {
    const scores = all(100);
    delete scores.voice;
    const v = judgeVideo({ scores, kind: "motion" });
    expect(v.pass).toBe(false);
    expect(v.failedSections).toContain("voice");
  });

  it("the total has to meet the overall mark too", () => {
    const start = startingMarks("motion");
    const v = judgeVideo({ scores: start, kind: "motion", overallMark: 99 });
    expect(v.pass).toBe(false);
    expect(weightedScore(start)).toBeLessThan(99);
  });

  it("marks rise towards target and stop there", () => {
    let m = startingMarks("motion");
    for (let i = 0; i < 20; i++) m = raiseMarks(m, "motion", 0.5);
    const t = targetMarks("motion");
    for (const s of SECTIONS) expect(m[s.id]).toBeLessThanOrEqual(t[s.id]);
    expect(m.script).toBeGreaterThan(95);
    expect(raiseOverall(90, 1)).toBe(96);
    expect(raiseOverall(90, 0)).toBe(90);
  });

  it("two judges: lower score wins, big gap needs a person", () => {
    const a = all(98);
    const b = all(97);
    const ok = mergeJudges(a, b, [], []);
    expect(ok.agree).toBe(true);
    expect(ok.scores.script).toBe(97);

    const c = { ...all(98), hook: 70 };
    const bad = mergeJudges(a, c, [], []);
    expect(bad.agree).toBe(false);
    expect(bad.scores.hook).toBe(70);

    const hard = mergeJudges(a, b, ["wrong_fact"], []);
    expect(hard.agree).toBe(false);
    expect(hard.hardFails).toEqual(["wrong_fact"]);
  });
});

describe("chaar repair ladder", () => {
  const base = {
    tried: [] as ("edit_fix" | "retry_part" | "motion_cover")[],
    spentCents: 0,
    videoBudgetCents: 1000,
    retryCostCents: 40,
    hasFallbackCard: true,
    editCanFix: true,
  };

  it("goes cheapest first", () => {
    expect(nextRepair(base)).toBe("edit_fix");
    expect(nextRepair({ ...base, tried: ["edit_fix"] })).toBe("retry_part");
    expect(nextRepair({ ...base, tried: ["edit_fix", "retry_part"] })).toBe("motion_cover");
  });

  it("skips an edit fix that cannot help", () => {
    expect(nextRepair({ ...base, editCanFix: false })).toBe("retry_part");
  });

  it("never retries past the spending cap", () => {
    expect(repairCapCents(1000)).toBe(150);
    expect(nextRepair({ ...base, tried: ["edit_fix"], spentCents: 120 })).toBe("motion_cover");
  });

  it("replaces the whole video when nothing is left", () => {
    expect(nextRepair({ ...base, tried: ["edit_fix", "retry_part"], hasFallbackCard: false })).toBe("motion_only_copy");
    expect(nextRepair({ ...base, tried: ["edit_fix", "retry_part", "motion_cover"] })).toBe("motion_only_copy");
  });
});

describe("chaar failure log", () => {
  it("every reason code has a section", () => {
    for (const r of REASON_CODES) expect(REASON_SECTION[r]).toBeTruthy();
  });

  it("unknown reasons become other, and counts are sorted", () => {
    const now = new Date("2026-12-11T00:00:00Z");
    const a = makeFailure({ videoId: "v1", reason: "hook_weak", fixed: true, now });
    const b = makeFailure({ videoId: "v2", reason: "made_up", fixed: false, now });
    const c = makeFailure({ videoId: "v3", reason: "hook_weak", fixed: true, now });
    expect(b.reason).toBe("other");
    expect(a.section).toBe("hook");
    expect(countReasons([a, b, c])[0]).toEqual({ reason: "hook_weak", count: 2 });
  });
});

import { blankFrameCheck, contrastRatio, loudnessCheck, platformCheck, textContrastCheck } from "../lib/video-studio/chaar/checks";
import { calibrate, readyToRaiseMarks, type Rating } from "../lib/video-studio/chaar/ratings";

describe("chaar checks", () => {
  it("contrast ratio matches known values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBe(21);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
    expect(contrastRatio("nope", "#ffffff")).toBeNull();
  });

  it("text contrast: good passes, bad is a hard fail", () => {
    expect(textContrastCheck(7).score).toBe(100);
    expect(textContrastCheck(3.8).hardFail).toBeUndefined();
    expect(textContrastCheck(2).hardFail).toBe("unreadable_text");
    expect(textContrastCheck(null).hardFail).toBe("unreadable_text");
  });

  it("loudness: near -14 passes, a hot peak is a hard fail", () => {
    expect(loudnessCheck(-14.3, -2).score).toBe(100);
    expect(loudnessCheck(-20, -2).score).toBeLessThan(100);
    expect(loudnessCheck(-14, 0).hardFail).toBe("clipped_audio");
  });

  it("blank frames and platform shape", () => {
    expect(blankFrameCheck([40, 80, 120]).score).toBe(100);
    expect(blankFrameCheck([40, 0, 120]).hardFail).toBe("blank_frame");
    expect(platformCheck({ width: 1080, height: 1920, seconds: 20, hasAudio: true }).score).toBe(100);
    expect(platformCheck({ width: 1920, height: 1080, seconds: 20, hasAudio: true }).score).toBe(0);
    expect(platformCheck({ width: 1080, height: 1920, seconds: 80, hasAudio: false }).issues.length).toBe(2);
  });
});

describe("chaar calibration", () => {
  const mk = (videoId: string, pass: boolean): Rating => ({ videoId, pass, rater: "Robin", language: "hi", at: "2026-12-11T00:00:00Z" });

  it("counts agreement and false passes", () => {
    const judge = { a: true, b: true, c: false, d: false };
    const c = calibrate(judge, [mk("a", true), mk("b", false), mk("c", false), mk("d", true), mk("zzz", true)]);
    expect(c.rated).toBe(4);
    expect(c.agreement).toBe(0.5);
    expect(c.falsePasses).toBe(1);
    expect(c.falseFails).toBe(1);
  });

  it("only allows raising marks with enough good ratings", () => {
    expect(readyToRaiseMarks({ rated: 10, agreement: 1, falsePasses: 0, falsePassRate: 0, falseFails: 0 })).toBe(false);
    expect(readyToRaiseMarks({ rated: 60, agreement: 0.95, falsePasses: 1, falsePassRate: 0.017, falseFails: 2 })).toBe(true);
    expect(readyToRaiseMarks({ rated: 60, agreement: 0.95, falsePasses: 6, falsePassRate: 0.1, falseFails: 0 })).toBe(false);
  });
});
