/**
 * Quality review of a finished video, judged by Claude from a contact sheet of its frames.
 * Pure helpers (prompt and parsing) so they can be tested; the network call lives in the route.
 * It reports only: it never changes a video. It cannot hear the music.
 */
export interface ReviewDefect {
  tiles: string;
  time: string;
  type: string;
  detail: string;
  severity: "high" | "medium" | "low";
  badShot: number | null;
}

export interface VideoReview {
  verdict: "pass" | "fix";
  score: number;
  defects: ReviewDefect[];
  hook: string;
  fixSuggestions: string[];
  reviewedAt: string;
}

export const REVIEW_STEP_SEC = 0.5;
export const REVIEW_COLS = 6;

export function reviewRows(durationSec: number): number {
  return Math.min(6, Math.max(1, Math.ceil(durationSec / REVIEW_STEP_SEC / REVIEW_COLS)));
}

export function buildReviewPrompt(business: string, durationSec: number): string {
  return [
    `You are a strict quality reviewer of an AI-generated short ad for ${business}. The picture is a contact sheet of the video: frames every ${REVIEW_STEP_SEC} s, read left to right then top to bottom, tile 1 = 0.0 s, tile 2 = ${REVIEW_STEP_SEC} s, and so on. The video is ${durationSec.toFixed(1)} s long. Use the tile number to give time stamps.`,
    "List every defect a viewer would notice. Be specific. Do not praise and do not invent problems you cannot see. Frames caught halfway through a slide or fade transition are NOT defects.",
    "Known and intended, never defects: the last 2 to 2.5 seconds are a dark end card with the business name typed letter by letter by the editor (small text on a near-black frame is normal); captions appear only on some shots; slide and fade transitions; the brand name appearing only on that end card. Never ask for a logo (the AI must not draw logos) and never write a generic 'looks AI-made' defect. Only report problems that a specific tile shows. Also report as a medium defect any tile where the picture fills only part of the frame with solid black bars above or below it (outside the final end card).",
    "Check: (1) collage, three-strip or split frames inside one shot (a sharp middle band with blurred bands above and below is a defect); (2) odd liquids, melting or morphing objects; (3) distorted hands or fingers, faces; (4) the food changing between shots (different layers, bun, size, raw then cooked in the wrong order); (5) readable logos, signs or brand text drawn by the AI, or garbled letters; (6) captions that are small, low contrast or over a busy part of the picture; (7) a weak first second.",
    'Return strict JSON only: {"verdict":"pass"|"fix","score":number 0-10,"defects":[{"tiles":string,"time":string,"type":string,"detail":string,"severity":"high"|"medium"|"low","badShot":number|null}],"hook":string,"fixSuggestions":string[]}. Use "fix" if any high defect or two or more medium ones. badShot = the 1-based shot number to remake if one shot is the cause, else null.',
  ].join("\n");
}

const str = (v: unknown, n: number): string => (typeof v === "string" ? v.trim().slice(0, n) : "");

export function parseReview(text: string, now: Date = new Date()): VideoReview {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("review_not_json");
  const o = JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>;
  const sev = (v: unknown): ReviewDefect["severity"] => (v === "high" || v === "medium" || v === "low" ? v : "low");
  const defects: ReviewDefect[] = (Array.isArray(o.defects) ? o.defects : []).slice(0, 12).map((d) => {
    const x = (d ?? {}) as Record<string, unknown>;
    const bad = typeof x.badShot === "number" && Number.isInteger(x.badShot) && x.badShot > 0 && x.badShot <= 20 ? x.badShot : null;
    return { tiles: str(x.tiles, 20), time: str(x.time, 30), type: str(x.type, 60), detail: str(x.detail, 300), severity: sev(x.severity), badShot: bad };
  }).filter((d) => d.detail);
  const score = typeof o.score === "number" && Number.isFinite(o.score) ? Math.max(0, Math.min(10, Math.round(o.score * 10) / 10)) : 0;
  // The verdict follows the rule, not the model's mood: any high defect or two medium ones means fix.
  const high = defects.filter((d) => d.severity === "high").length;
  const medium = defects.filter((d) => d.severity === "medium").length;
  const verdict: VideoReview["verdict"] = high > 0 || medium >= 2 ? "fix" : "pass";
  return {
    verdict, score, defects, hook: str(o.hook, 300),
    fixSuggestions: (Array.isArray(o.fixSuggestions) ? o.fixSuggestions : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 6),
    reviewedAt: now.toISOString(),
  };
}
