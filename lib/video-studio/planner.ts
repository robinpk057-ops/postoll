/**
 * Planner core (step 1). Turns a user's request into a checked, costed plan.
 * Pure: the script writer (an AI) is injected, so tests need no network.
 *
 * Order matters and nothing is paid for until every check passes:
 *   1. basic input checks
 *   2. script written
 *   3. locked facts check (brand name, address, phone are never altered) - one automatic rewrite
 *   4. safety gate
 *   5. cost estimate against the per-video cap
 *   6. credit cost for the user
 */
import { checkTextAgainstFacts, type FactIssue, type LockedFact } from "./locked-facts";
import { runSafetyGate, type AiCheck, type GateIssue, type ScriptShot } from "./safety-gate";
import { checkBudget, VIDEO_CAP_USD } from "./budget";
import { estimateClipCostUsd, modelsForTier } from "./models";

export type VoiceMode = "none" | "narrator" | "characters";

export interface PlanRequest {
  idea: string;
  style: string;
  tier: "default" | "premium";
  totalSeconds: number;
  voiceMode: VoiceMode;
  facts: LockedFact[];
  /** Real photos or clips the user gave; used as first frames or edited in directly. */
  referenceImages: number;
  realPersonConsent?: boolean;
  /** The user's brand colour (RRGGBB), used as the accent if readable. */
  brandAccent?: string;
  /** Which real photos are available and what they show, in the user's exact words. */
  assetBrief?: string;
}

export interface PlannedShot extends ScriptShot {
  /** Text drawn by the editor, taken only from the script or locked facts. */
  overlayText?: string;
  /** Which user image to start from, if any (index into the user's references). */
  referenceIndex?: number;
}

export interface WrittenScript {
  title: string;
  caption: string;
  shots: PlannedShot[];
  narration?: string;
  /** Short mood for the instrumental background track, e.g. "warm upbeat acoustic". */
  musicMood?: string;
}

export type ScriptWriter = (req: PlanRequest, feedback?: string[]) => Promise<WrittenScript>;

export interface PlanDeps {
  writeScript: ScriptWriter;
  /** Optional cheap AI safety check, passed straight to the gate. */
  aiCheck?: AiCheck;
}

export type PlanResult =
  | {
      ok: true;
      script: WrittenScript;
      modelId: string;
      estimateUsd: number;
      credits: number;
      reworked: boolean;
    }
  | { ok: false; reason: "bad_input" | "facts" | "safety" | "too_expensive"; messages: string[] };

/** Added to every stored AI shot prompt so models never draw writing; text comes from the editor. */
export const NO_TEXT_SUFFIX = " No text, no signs, no logos, no writing, no watermark anywhere in the frame.";

/** Placeholder until final pricing is set after the real tests. */
export function creditsFor(estimateUsd: number): number {
  return Math.max(1, Math.ceil(estimateUsd * 25));
}

function allText(s: WrittenScript): string {
  return [s.title, s.caption, s.narration ?? "", ...s.shots.flatMap((x) => [x.prompt, x.dialogue ?? "", x.overlayText ?? ""])].join("\n");
}

function factIssuesMessages(issues: FactIssue[]): string[] {
  return issues.map((i) => `"${i.found}" is not exactly "${i.fact}"`);
}

export async function planVideo(req: PlanRequest, deps: PlanDeps): Promise<PlanResult> {
  const idea = (req.idea ?? "").trim();
  if (!idea) return { ok: false, reason: "bad_input", messages: ["Describe what the video should show."] };
  if (!Number.isFinite(req.totalSeconds) || req.totalSeconds < 5 || req.totalSeconds > 45) {
    return { ok: false, reason: "bad_input", messages: ["Video length must be between 5 and 45 seconds."] };
  }

  let script = await deps.writeScript({ ...req, idea });
  let reworked = false;

  // Locked facts: any near-miss gets one automatic rewrite, then blocks.
  let issues = checkTextAgainstFacts(allText(script), req.facts);
  if (issues.length) {
    script = await deps.writeScript({ ...req, idea }, factIssuesMessages(issues));
    reworked = true;
    issues = checkTextAgainstFacts(allText(script), req.facts);
    if (issues.length) return { ok: false, reason: "facts", messages: factIssuesMessages(issues) };
  }

  const runGate = (sc: WrittenScript) =>
    runSafetyGate(
      { script: { title: sc.title, caption: sc.caption, shots: sc.shots, realPersonConsent: req.realPersonConsent } },
      deps.aiCheck ? { aiCheck: deps.aiCheck } : undefined,
    );
  let gate = await runGate(script);
  // "fix" issues get one automatic rewrite; "block" never does.
  if (gate.verdict === "fix" && !reworked) {
    script = await deps.writeScript({ ...req, idea }, gate.issues.map((g: GateIssue) => g.message));
    reworked = true;
    const again = checkTextAgainstFacts(allText(script), req.facts);
    if (again.length) return { ok: false, reason: "facts", messages: factIssuesMessages(again) };
    gate = await runGate(script);
  }
  if (gate.verdict !== "pass") {
    return { ok: false, reason: "safety", messages: gate.issues.map((g: GateIssue) => g.message) };
  }

  const model = modelsForTier(req.tier)[0];
  if (!model) return { ok: false, reason: "bad_input", messages: ["No video model is available for this plan."] };
  // Shots that start from the user's own image and need only a camera move are free to cost;
  // the estimate counts every shot as generated, which is the safe upper bound.
  const maxClip = Math.max(...model.durations);
  // A shot longer than the model allows is split later, so it is costed per second (never under-counted).
  const shotCost = (sec: number) => (sec > maxClip ? sec * model.costPerSecondUsd : estimateClipCostUsd(model.id, sec));
  const estimateUsd = Number(script.shots.reduce((sum, s) => sum + shotCost(s.seconds), 0).toFixed(4));
  const cap = req.tier === "premium" ? VIDEO_CAP_USD.premium : VIDEO_CAP_USD.standard;
  const budget = checkBudget({ nextCostUsd: estimateUsd, videoSpentUsd: 0, videoCapUsd: cap, userDaySpentUsd: 0, userDayCapUsd: cap, globalDaySpentUsd: 0, globalDayCapUsd: cap });
  if (!budget.ok) {
    return { ok: false, reason: "too_expensive", messages: ["This video would cost more than the per-video limit. Try a shorter length."] };
  }

  const shots = script.shots.map((s) => ({ ...s, prompt: s.prompt + NO_TEXT_SUFFIX }));
  return { ok: true, script: { ...script, shots }, modelId: model.id, estimateUsd, credits: creditsFor(estimateUsd), reworked };
}
