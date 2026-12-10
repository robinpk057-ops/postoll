/**
 * Reference analysis: the user's own saved reference video (frames plus caption, hashtags and
 * length they provide) is studied for why it works. Honest limits: Claude sees still frames only,
 * not motion or sound, and social sites cannot be downloaded, so the user supplies the file.
 * Output feeds the Director as "inspiration", never as something to copy: footage, text,
 * logos and music from a reference are never reused.
 */
export interface ReferenceInput {
  /** Still frames (https URLs or data URIs) in time order, usually 6 to 12. */
  frames: string[];
  durationSec?: number;
  caption?: string;
  hashtags?: string[];
  /** What the user says they like about it. */
  note?: string;
}

export interface ReferenceAnalysis {
  hook: string;
  structure: string[];
  pacing: string;
  shotTypes: string[];
  colour: string;
  textStyle: string;
  whyItWorks: string[];
  betterVersion: string[];
}

export function buildReferencePrompt(r: ReferenceInput): { system: string; user: string } {
  return {
    system: [
      "You are a senior short-form video editor studying a reference video from still frames. Return strict JSON only.",
      "You only see still frames in time order: say nothing about audio or exact motion you cannot see; describe what the frames imply.",
      "Explain why it works (hook, story, pacing, shot variety, colour, text), then how a NEW video for a different business could be better while only taking the idea, never the footage, text, logos or music.",
      'Return: {"hook": string, "structure": string[], "pacing": string, "shotTypes": string[], "colour": string, "textStyle": string, "whyItWorks": string[], "betterVersion": string[]}',
    ].join("\n"),
    user: [
      `Frames: ${r.frames.length}${r.durationSec ? ` over ${r.durationSec}s` : ""}`,
      r.caption ? `Caption: ${r.caption}` : "",
      r.hashtags?.length ? `Hashtags: ${r.hashtags.join(" ")}` : "",
      r.note ? `User note: ${r.note}` : "",
    ].filter(Boolean).join("\n"),
  };
}

const s = (v: unknown, n: number): string => (typeof v === "string" ? v.trim().slice(0, n) : "");
const l = (v: unknown, n: number, m: number): string[] => (Array.isArray(v) ? v.map((x) => s(x, m)).filter(Boolean).slice(0, n) : []);

export function parseReference(text: string): ReferenceAnalysis {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("reference_not_json");
  const o = JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>;
  return {
    hook: s(o.hook, 300), structure: l(o.structure, 8, 200), pacing: s(o.pacing, 300), shotTypes: l(o.shotTypes, 8, 100),
    colour: s(o.colour, 200), textStyle: s(o.textStyle, 200), whyItWorks: l(o.whyItWorks, 6, 240), betterVersion: l(o.betterVersion, 6, 240),
  };
}

export function referenceNotes(a: ReferenceAnalysis): string {
  return [
    a.hook ? `Reference hook: ${a.hook}` : "", a.pacing ? `Reference pacing: ${a.pacing}` : "",
    a.whyItWorks.length ? `Why it works: ${a.whyItWorks.join("; ")}` : "",
    a.betterVersion.length ? `Make ours better: ${a.betterVersion.join("; ")}` : "",
  ].filter(Boolean).join("\n");
}
