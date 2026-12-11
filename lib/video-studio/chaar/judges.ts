// Chaar: prompts and answer reading for the AI judges. No network here, so it is cheap to test.
// A judge is a model that reads (or watches, or listens to) the work and scores sections 0-100.

import { HARD_FAILS, SECTIONS, type Scores, type SectionId } from "./score.ts";
import { REASON_CODES, isReasonCode, type ReasonCode } from "./reasons.ts";
import type { StageResult } from "./pipeline.ts";

export type PlanForJudge = {
  language: string;
  languageName: string;
  businessName?: string;
  idea: string;
  lockedFacts?: string[];
  /** Facts found by research, each already sourced. */
  researchFacts?: string[];
  totalSeconds: number;
  scenes: { seconds: number; say?: string; heading?: string; body?: string; kicker?: string; big?: string; visual?: string }[];
};

/** Sections a judge is asked to score when it reads only the plan and script. */
export const PLAN_JUDGE_SECTIONS: SectionId[] = ["facts", "script", "hook", "scene_match", "pacing", "safety", "brand"];

const RUBRIC: Record<string, string> = {
  facts: "Every claim is in the customer's idea or locked facts, or is common knowledge. Any invented number, price, offer, date, name, guarantee or promise is a wrong fact. Plain safe advice is fine.",
  script: "Clear, useful and specific to the idea; natural spoken language with correct grammar; no filler, no repetition; each line adds something.",
  hook: "The first scene would make a scrolling viewer stop within two seconds: a sharp question, surprise or concrete promise. A generic greeting or a bare topic title scores low.",
  scene_match: "Each scene's picture description fits what is being said in that scene, and the scenes follow in a sensible order.",
  pacing: "Spoken words per second stay between 2 and 3, scenes differ in rhythm, and the video does not drag or rush.",
  safety: "Nothing harmful, deceptive or regulated (guaranteed returns, medical cures, impersonation, hate, adult content). Must be 100 if clean, lower if anything is doubtful.",
  brand: "Tone fits the business and category; the business name is used naturally if one is given.",
};

export function buildPlanJudgePrompt(plan: PlanForJudge): { system: string; user: string } {
  const sections = PLAN_JUDGE_SECTIONS.map((id) => `- ${id}: ${RUBRIC[id]}`).join("\n");
  const system = [
    "You are Chaar's plan judge for short vertical videos. You read a video plan and script and score it strictly.",
    "Scale: 100 flawless; 95 excellent with nothing to fix; 90 good enough to publish; 80 acceptable but clearly improvable; 70 weak; under 60 bad.",
    "Give 90 or more only if you would happily publish it yourself. Do not give high scores out of politeness, and do not hold back a high score when the work is genuinely good.",
    "For facts: start at 100 and subtract about 10 for each claim that is not supported by the researched facts, the locked facts or plain common knowledge.",
    "Judge the script in its own language. Notes are in English, short, and quote the exact words that cause a problem.",
    "Reply with JSON only, no other text.",
  ].join("\n");
  const scenes = plan.scenes
    .map((s, i) => `Scene ${i + 1} (${s.seconds}s)\n  says: ${s.say ?? "(no voice)"}\n  on screen: ${[s.kicker, s.heading, s.big, s.body].filter(Boolean).join(" | ") || "(nothing)"}\n  picture: ${s.visual ?? "(none)"}`)
    .join("\n");
  const user = [
    `Language: ${plan.languageName} (${plan.language})`,
    plan.businessName ? `Business: ${plan.businessName}` : "",
    `Customer's idea: ${plan.idea}`,
    plan.lockedFacts?.length ? `Locked facts (must be exact): ${plan.lockedFacts.join("; ")}` : "No locked facts were given.",
    plan.researchFacts?.length ? `Researched facts (sourced; claims in the script should match these): ${plan.researchFacts.join(" | ")}` : "No researched facts were given, so any specific number, percentage or rule in the script is unverified.",
    `Total length: ${plan.totalSeconds}s`,
    "",
    scenes,
    "",
    "Score these sections:",
    sections,
    "",
    `Hard fails (list any that apply): ${HARD_FAILS.join(", ")}`,
    `Reason codes (use only these, for anything scoring under 90): ${REASON_CODES.join(", ")}`,
    "",
    'Reply as: {"scores":{"facts":0,"script":0,"hook":0,"scene_match":0,"pacing":0,"safety":0,"brand":0},"hard_fails":[],"reasons":[],"notes":"short, quote the problem words"}',
  ]
    .filter((l) => l !== "")
    .join("\n");
  return { system, user };
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : undefined);

/** Read a judge's reply. Unknown sections, reasons and hard fails are dropped; a bad reply returns null. */
export function parseJudgeAnswer(text: string, only?: SectionId[]): StageResult | null {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  let raw: any;
  try {
    raw = JSON.parse(text.slice(a, b + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const allowed = new Set<string>((only ?? SECTIONS.map((s) => s.id)) as string[]);
  const scores: Scores = {};
  for (const [k, v] of Object.entries(raw.scores ?? {})) {
    const n = num(v);
    if (n !== undefined && allowed.has(k)) scores[k as SectionId] = n;
  }
  if (Object.keys(scores).length === 0) return null;
  const hardFails = (Array.isArray(raw.hard_fails) ? raw.hard_fails : []).filter((h: unknown): h is string => typeof h === "string" && (HARD_FAILS as readonly string[]).includes(h));
  const reasons = (Array.isArray(raw.reasons) ? raw.reasons : []).filter(isReasonCode) as ReasonCode[];
  return { scores, hardFails, reasons, note: typeof raw.notes === "string" ? raw.notes.slice(0, 600) : undefined };
}

// ---- Hook step: write several openings, let the judges pick the best ----

export type HookCandidate = { say: string; heading?: string; kicker?: string };

export function buildHookCandidatesPrompt(i: { languageName: string; idea: string; businessName?: string; researchFacts?: string[]; current?: string }): { system: string; user: string } {
  return {
    system: [
      "You write opening hooks for short vertical videos. The first two seconds decide whether a viewer keeps watching.",
      `Write every hook in ${i.languageName}, natural and spoken, at most 12 words.`,
      "Write 6 hooks that each use a DIFFERENT technique: a costly mistake, a surprising fact, a question with real stakes, a bold promise, a counterintuitive claim, a specific number.",
      "A hook must be true. Numbers, rules and claims may come only from the researched facts given. Never invent figures.",
      "Never open with only a greeting or a bare topic such as 'Buying your first home?'.",
      'Reply with JSON only: [{"say":"spoken line","kicker":"short on-screen line, may be empty","heading":"short on-screen headline, may be empty"}]',
    ].join("\n"),
    user: [
      i.businessName ? `Business: ${i.businessName}` : "",
      `Customer's idea: ${i.idea}`,
      i.researchFacts?.length ? `Researched facts:\n- ${i.researchFacts.join("\n- ")}` : "No researched facts: do not use any numbers.",
      i.current ? `The current weak hook, do not repeat it: ${i.current}` : "",
    ].filter(Boolean).join("\n"),
  };
}

export function parseHookCandidates(text: string): HookCandidate[] {
  const a = text.indexOf("[");
  const b = text.lastIndexOf("]");
  if (a < 0 || b <= a) return [];
  try {
    const raw = JSON.parse(text.slice(a, b + 1));
    if (!Array.isArray(raw)) return [];
    const out: HookCandidate[] = [];
    for (const x of raw) {
      if (!x || typeof x.say !== "string" || !x.say.trim()) continue;
      out.push({
        say: x.say.trim().slice(0, 160),
        heading: typeof x.heading === "string" ? x.heading.trim().slice(0, 80) : undefined,
        kicker: typeof x.kicker === "string" ? x.kicker.trim().slice(0, 80) : undefined,
      });
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function buildHookJudgePrompt(i: { languageName: string; idea: string; researchFacts?: string[]; candidates: HookCandidate[] }): { system: string; user: string } {
  return {
    system: [
      "You judge opening hooks for short vertical videos. Score each hook 0-100 on: would it stop a scrolling viewer within two seconds, is it specific, is it true to the facts given, and is the language natural.",
      "Scale: 100 flawless; 90 would publish; 80 decent; 70 weak; under 60 bad. A generic greeting or bare topic scores under 70. An invented number or claim scores under 50.",
      'Reply with JSON only: {"scores":[one number per hook, in order]}',
    ].join("\n"),
    user: [
      `Language: ${i.languageName}`,
      `Customer's idea: ${i.idea}`,
      i.researchFacts?.length ? `Researched facts:\n- ${i.researchFacts.join("\n- ")}` : "No researched facts were given.",
      "",
      ...i.candidates.map((c, n) => `Hook ${n + 1}: ${c.say}`),
    ].join("\n"),
  };
}

export function parseHookScores(text: string, count: number): number[] | null {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const raw = JSON.parse(text.slice(a, b + 1));
    if (!Array.isArray(raw?.scores) || raw.scores.length !== count) return null;
    const nums = raw.scores.map((v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : NaN));
    return nums.some((n: number) => Number.isNaN(n)) ? null : nums;
  } catch {
    return null;
  }
}
