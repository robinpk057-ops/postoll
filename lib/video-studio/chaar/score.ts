// Chaar: the scoring formula. Pure rules, no network, no cost.
// A video passes only if: no hard fail, every section meets its own pass mark,
// and the weighted total meets the overall pass mark.

export type VideoKind = "motion" | "footage";

export type SectionId =
  | "facts"
  | "script"
  | "hook"
  | "scene_match"
  | "visual"
  | "text"
  | "voice"
  | "music"
  | "edits"
  | "pacing"
  | "brand"
  | "safety"
  | "platform";

export type Section = {
  id: SectionId;
  name: string;
  weight: number;
  /** Long-term pass mark (0-100). */
  target: number;
  /** True when the section starts at its target (no easing while we calibrate). */
  strictFromStart: boolean;
};

// Weights add up to 100. Safety is a hard gate: it must be 100.
export const SECTIONS: Section[] = [
  { id: "facts", name: "Research and facts", weight: 10, target: 98, strictFromStart: false },
  { id: "script", name: "Script", weight: 10, target: 96, strictFromStart: false },
  { id: "hook", name: "Hook", weight: 10, target: 96, strictFromStart: false },
  { id: "scene_match", name: "Scene matches script", weight: 8, target: 96, strictFromStart: false },
  { id: "visual", name: "Visual quality and continuity", weight: 12, target: 96, strictFromStart: false },
  { id: "text", name: "On-screen text and captions", weight: 10, target: 98, strictFromStart: true },
  { id: "voice", name: "Voice", weight: 10, target: 96, strictFromStart: false },
  { id: "music", name: "Music and mix", weight: 5, target: 96, strictFromStart: false },
  { id: "edits", name: "Edits and transitions", weight: 8, target: 94, strictFromStart: false },
  { id: "pacing", name: "Pacing and flow", weight: 5, target: 94, strictFromStart: false },
  { id: "brand", name: "Brand and style fit", weight: 5, target: 94, strictFromStart: false },
  { id: "safety", name: "Safety and policy", weight: 4, target: 100, strictFromStart: true },
  { id: "platform", name: "Platform fit", weight: 3, target: 100, strictFromStart: true },
];

export const HARD_FAILS = [
  "wrong_fact",
  "unsafe_content",
  "unreadable_text",
  "wrong_language",
  "voice_differs_from_script",
  "blank_frame",
  "clipped_audio",
] as const;
export type HardFail = (typeof HARD_FAILS)[number];

/** First overall pass mark (Robin, 11 December). Raised later as patterns are learned. */
export const START_OVERALL_MARK = 90;
/** Where the overall mark is heading. */
export const TARGET_OVERALL_MARK = 96;
const SECTION_FLOOR = 85;
const EASE = 6;

export type Marks = Record<SectionId, number>;
export type Scores = Partial<Record<SectionId, number>>;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Long-term pass marks. Footage is allowed a lower visual mark than motion graphics. */
export function targetMarks(kind: VideoKind): Marks {
  const out = {} as Marks;
  for (const s of SECTIONS) out[s.id] = s.id === "visual" && kind === "footage" ? 92 : s.target;
  return out;
}

/** Pass marks to start with: about 6 below target, never below 85, except the strict sections. */
export function startingMarks(kind: VideoKind): Marks {
  const target = targetMarks(kind);
  const out = {} as Marks;
  for (const s of SECTIONS) {
    out[s.id] = s.strictFromStart ? target[s.id] : Math.max(SECTION_FLOOR, target[s.id] - EASE);
  }
  return out;
}

/** Move the marks (and the overall mark) a step towards target. step is 0..1. */
export function raiseMarks(current: Marks, kind: VideoKind, step: number): Marks {
  const target = targetMarks(kind);
  const out = {} as Marks;
  for (const s of SECTIONS) {
    const next = current[s.id] + (target[s.id] - current[s.id]) * clamp(step, 0, 1);
    out[s.id] = Math.min(target[s.id], Math.round(next * 10) / 10);
  }
  return out;
}

export function raiseOverall(current: number, step: number): number {
  const next = current + (TARGET_OVERALL_MARK - current) * clamp(step, 0, 1);
  return Math.min(TARGET_OVERALL_MARK, Math.round(next * 10) / 10);
}

/** Weighted total, 0..100. A missing section counts as 0. */
export function weightedScore(scores: Scores): number {
  let total = 0;
  for (const s of SECTIONS) total += (clamp(scores[s.id] ?? 0, 0, 100) * s.weight) / 100;
  return Math.round(total * 100) / 100;
}

export type Verdict = {
  pass: boolean;
  total: number;
  overallMark: number;
  hardFails: string[];
  /** Sections under their own pass mark (missing sections included). */
  failedSections: SectionId[];
};

export function judgeVideo(input: {
  scores: Scores;
  kind: VideoKind;
  hardFails?: string[];
  marks?: Marks;
  overallMark?: number;
}): Verdict {
  const marks = input.marks ?? startingMarks(input.kind);
  const overallMark = input.overallMark ?? START_OVERALL_MARK;
  const hardFails = [...new Set(input.hardFails ?? [])];
  const failedSections: SectionId[] = [];
  for (const s of SECTIONS) {
    const got = input.scores[s.id];
    if (got === undefined || Number.isNaN(got) || got < marks[s.id]) failedSections.push(s.id);
  }
  const total = weightedScore(input.scores);
  const pass = hardFails.length === 0 && failedSections.length === 0 && total >= overallMark;
  return { pass, total, overallMark, hardFails, failedSections };
}

export type TwoJudges =
  | { agree: true; scores: Scores; hardFails: string[] }
  | { agree: false; reason: string; scores: Scores; hardFails: string[] };

/**
 * Two judges (different model families) must agree.
 * Scores are merged by taking the lower one. If one judge passes a hard fail the
 * other found, or any section differs by more than `gap` points, it needs a person.
 */
export function mergeJudges(a: Scores, b: Scores, hardA: string[], hardB: string[], gap = 12): TwoJudges {
  const scores: Scores = {};
  let reason = "";
  for (const s of SECTIONS) {
    const x = a[s.id];
    const y = b[s.id];
    if (x === undefined || y === undefined) {
      scores[s.id] = Math.min(x ?? 0, y ?? 0);
      reason ||= `a judge did not score ${s.id}`;
      continue;
    }
    scores[s.id] = Math.min(x, y);
    if (Math.abs(x - y) > gap) reason ||= `judges differ by more than ${gap} on ${s.id}`;
  }
  const hardFails = [...new Set([...hardA, ...hardB])];
  if (hardA.length !== hardB.length || hardA.some((h) => !hardB.includes(h))) {
    reason ||= "judges disagree about a hard fail";
  }
  return reason ? { agree: false, reason, scores, hardFails } : { agree: true, scores, hardFails };
}
