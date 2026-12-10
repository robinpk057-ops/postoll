/**
 * The Director's answer, checked. Every style choice must be an id the library really has and
 * that fits the business kind; anything else falls back to the seeded pick, so a wrong answer
 * from the model can never break a video. Pure code.
 */
import { LOOKS, RHYTHMS, TYPE_LOOKS, KIND_MUSIC, type ContentKind, type StyleKit } from "../style-library";
import { TRENDS, type Trend } from "../trends";

export interface DirectorBrief {
  concept: string;
  hook: string;
  story: string[];
  trend: string;
  look: string;
  type: string;
  rhythm: string;
  music: string;
  humanFeel: string[];
  avoid: string[];
  /** Where each choice came from: "director" if the model's answer was valid, else "fallback". */
  source: Record<"trend" | "look" | "type" | "rhythm" | "music", "director" | "fallback">;
}

export interface AllowedIds { trend: string[]; look: string[]; type: string[]; rhythm: string[]; music: string[] }

const fits = (k: "*" | ContentKind[], kind: ContentKind): boolean => k === "*" || k.includes(kind);

export function allowedFor(kind: ContentKind): AllowedIds {
  return {
    trend: TRENDS.filter((t) => t.id !== "offer-countdown" && fits(t.kinds, kind)).map((t) => t.id),
    look: LOOKS.filter((l) => fits(l.kinds, kind)).map((l) => l.id),
    type: TYPE_LOOKS.filter((l) => fits(l.kinds, kind)).map((l) => l.id),
    rhythm: RHYTHMS.filter((l) => fits(l.kinds, kind)).map((l) => l.id),
    music: KIND_MUSIC[kind] ?? [],
  };
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

function extractJson(text: string): unknown {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("director_not_json");
  return JSON.parse(text.slice(a, b + 1));
}

export interface FallbackPick { trend: Trend; kit: StyleKit; music: string }

export function parseBrief(text: string, allowed: AllowedIds, fallback: FallbackPick): DirectorBrief {
  const o = extractJson(text) as Record<string, unknown>;
  const pick = (key: keyof AllowedIds, fb: string): [string, "director" | "fallback"] => {
    const v = str(o[key], 60);
    return v && allowed[key].includes(v) ? [v, "director"] : [fb, "fallback"];
  };
  const [trend, st] = pick("trend", fallback.trend.id);
  const [look, sl] = pick("look", fallback.kit.look.id);
  const [type, sy] = pick("type", fallback.kit.type.id);
  const [rhythm, sr] = pick("rhythm", fallback.kit.rhythm.id);
  const [music, sm] = pick("music", fallback.music);
  return {
    concept: str(o.concept, 400),
    hook: str(o.hook, 240),
    story: list(o.story, 8, 200),
    trend, look, type, rhythm, music,
    humanFeel: list(o.humanFeel, 6, 200),
    avoid: list(o.avoid, 6, 160),
    source: { trend: st, look: sl, type: sy, rhythm: sr, music: sm },
  };
}

/** The part of the brief the script writer reads. */
export function briefForWriter(b: DirectorBrief, opts: { withStory?: boolean } = {}): string {
  return [
    b.concept ? `CONCEPT: ${b.concept}` : "",
    b.hook ? `HOOK (first shot): ${b.hook}` : "",
    opts.withStory !== false && b.story.length ? `STORY BEATS: ${b.story.map((s, i) => `${i + 1}) ${s}`).join(" ")}` : "",
    b.humanFeel.length ? `HUMAN FEEL: ${b.humanFeel.join(" ")}` : "",
    b.avoid.length ? `AVOID: ${b.avoid.join("; ")}` : "",
  ].filter(Boolean).join("\n");
}
