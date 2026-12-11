// Chaar: the single flow. A video is only approved after every stage has passed.
// The stages themselves (writer, voice, pictures, render, judges) are passed in, so this file holds only
// the decisions: when to rewrite, when to repair, when to give up, and what to record.

import { judgeVideo, mergeJudges, SECTIONS, startingMarks, type Marks, type Scores, type SectionId, type VideoKind } from "./score.ts";
import { nextRepair, type RepairStep } from "./repair.ts";
import { makeFailure, type FailureRecord, type ReasonCode } from "./reasons.ts";

export type StageResult = { scores: Scores; hardFails: string[]; reasons: ReasonCode[]; note?: string; costCents?: number };
export type Part = { id: string; file?: string; hasFallbackCard: boolean };
export type PartCheck = { pass: boolean; reason?: ReasonCode; editCanFix?: boolean; costCents?: number };

export type Stages<Brief, Facts, Plan, Video> = {
  /** Research and fact sheet. Return what is known and sourced. */
  research: (brief: Brief) => Promise<Facts>;
  /** Write the plan and script. `feedback` lists what the last check did not like. */
  writePlan: (brief: Brief, facts: Facts, feedback: string[]) => Promise<Plan | null>;
  /** Score the plan before any video money is spent (facts, script, hook, safety, platform...). */
  checkPlan: (plan: Plan, facts: Facts) => Promise<StageResult>;
  buildParts: (plan: Plan) => Promise<Part[]>;
  checkPart: (part: Part) => Promise<PartCheck>;
  /** Apply one repair step to a part. Null means the repair did not work. */
  repairPart: (part: Part, step: RepairStep) => Promise<{ part: Part; costCents?: number } | null>;
  assemble: (plan: Plan, parts: Part[]) => Promise<Video>;
  /** Two judges from different model families score the finished video. */
  checkFinal: (video: Video, plan: Plan) => Promise<{ a: StageResult; b: StageResult }>;
  /** A cheap motion-only version, used when repairs run out. */
  fallback?: (plan: Plan) => Promise<Video | null>;
};

export type Options = {
  kind: VideoKind;
  videoBudgetCents: number;
  /** What a retry of one part costs (cents). */
  retryCostCents: number;
  maxPlanTries?: number;
  marks?: Marks;
  overallMark?: number;
};

export type Outcome<Plan, Video> = {
  status: "approved" | "needs_review" | "rejected" | "plan_failed" | "replaced_by_fallback";
  plan?: Plan;
  video?: Video;
  total?: number;
  failures: FailureRecord[];
  spentCents: number;
  log: string[];
};

/** Sections the plan check is responsible for. */
export const PLAN_SECTIONS: SectionId[] = ["facts", "script", "hook", "safety", "brand"];

function combine(...all: Scores[]): Scores {
  const out: Scores = {};
  for (const s of SECTIONS) {
    const vals = all.map((x) => x[s.id]).filter((v): v is number => typeof v === "number");
    if (vals.length) out[s.id] = Math.min(...vals);
  }
  return out;
}

export async function runPipeline<Brief, Facts, Plan, Video>(
  stages: Stages<Brief, Facts, Plan, Video>,
  brief: Brief,
  videoId: string,
  opts: Options,
): Promise<Outcome<Plan, Video>> {
  const marks = opts.marks ?? startingMarks(opts.kind);
  const failures: FailureRecord[] = [];
  const log: string[] = [];
  let spent = 0;
  const say = (m: string) => log.push(m);

  // 1-4. Research, plan, and the plan check. A weak plan is rewritten; nothing has been built yet.
  const facts = await stages.research(brief);
  spent += 0;
  let plan: Plan | null = null;
  let planScores: Scores = {};
  let feedback: string[] = [];
  const tries = opts.maxPlanTries ?? 3;
  for (let attempt = 1; attempt <= tries; attempt++) {
    const candidate = await stages.writePlan(brief, facts, feedback);
    if (!candidate) { say(`plan ${attempt}: the writer gave nothing`); continue; }
    const check = await stages.checkPlan(candidate, facts);
    spent += check.costCents ?? 0;
    const bad = PLAN_SECTIONS.filter((id) => check.scores[id] === undefined || (check.scores[id] as number) < marks[id]);
    if (check.hardFails.length === 0 && bad.length === 0) { plan = candidate; planScores = check.scores; say(`plan ${attempt}: passed`); break; }
    for (const reason of check.reasons.length ? check.reasons : (["other"] as ReasonCode[])) {
      failures.push(makeFailure({ videoId, partId: "plan", reason, repair: "rewrite_plan", fixed: false }));
    }
    feedback = [...check.reasons, ...(check.note ? [check.note] : [])];
    say(`plan ${attempt}: failed (${[...check.hardFails, ...bad].join(", ")}), rewriting`);
  }
  if (!plan) return { status: "plan_failed", failures, spentCents: spent, log };
  // The rewrite worked if a later attempt passed.
  for (const f of failures) if (f.partId === "plan") f.fixed = true;

  // 5-7. Build, then check each part as it exists; repair cheapest first.
  const built = await stages.buildParts(plan);
  const parts: Part[] = [];
  let repairSpent = 0;
  for (const original of built) {
    let cur = original;
    const tried: RepairStep[] = [];
    let firstFail: FailureRecord | null = null;
    for (;;) {
      const c = await stages.checkPart(cur);
      spent += c.costCents ?? 0;
      if (c.pass) {
        if (firstFail) firstFail.fixed = true;
        break;
      }
      const rec = makeFailure({ videoId, partId: cur.id, reason: c.reason ?? "other", fixed: false });
      failures.push(rec);
      firstFail ??= rec;
      const choice = nextRepair({
        tried,
        spentCents: repairSpent,
        videoBudgetCents: opts.videoBudgetCents,
        retryCostCents: opts.retryCostCents,
        hasFallbackCard: cur.hasFallbackCard,
        editCanFix: c.editCanFix ?? false,
      });
      rec.repair = choice;
      if (choice === "motion_only_copy") {
        say(`part ${cur.id}: no repair left, using the motion-only copy`);
        const video = stages.fallback ? await stages.fallback(plan) : null;
        return video
          ? { status: "replaced_by_fallback", plan, video, failures, spentCents: spent, log }
          : { status: "rejected", plan, failures, spentCents: spent, log };
      }
      tried.push(choice);
      const r = await stages.repairPart(cur, choice);
      if (!r) { say(`part ${cur.id}: ${choice} did not work`); continue; }
      repairSpent += r.costCents ?? 0;
      spent += r.costCents ?? 0;
      cur = r.part;
      say(`part ${cur.id}: ${choice} applied`);
    }
    parts.push(cur);
  }

  // 8-9. Assemble, then two judges. Only a pass is approved.
  const video = await stages.assemble(plan, parts);
  const { a, b } = await stages.checkFinal(video, plan);
  spent += (a.costCents ?? 0) + (b.costCents ?? 0);
  const merged = mergeJudges(a.scores, b.scores, a.hardFails, b.hardFails);
  const verdict = judgeVideo({
    scores: combine(planScores, merged.scores),
    kind: opts.kind,
    hardFails: merged.hardFails,
    marks,
    overallMark: opts.overallMark,
  });
  const reasons = [...a.reasons, ...b.reasons];
  if (!merged.agree) {
    failures.push(makeFailure({ videoId, reason: "judges_disagree", fixed: false }));
    say(`judges disagree: ${merged.reason}`);
    return { status: "needs_review", plan, video, total: verdict.total, failures, spentCents: spent, log };
  }
  if (!verdict.pass) {
    for (const reason of reasons.length ? [...new Set(reasons)] : (["other"] as ReasonCode[])) {
      failures.push(makeFailure({ videoId, reason, fixed: false }));
    }
    say(`final check failed (${[...verdict.hardFails, ...verdict.failedSections].join(", ")})`);
    return { status: "rejected", plan, video, total: verdict.total, failures, spentCents: spent, log };
  }
  say(`approved with ${verdict.total}`);
  return { status: "approved", plan, video, total: verdict.total, failures, spentCents: spent, log };
}
