/**
 * Motion engine: one model call that turns the customer's idea into a scene list, in the customer's language.
 * The scenes, the spoken lines and the picture descriptions all come from here. Pure code except for the chat
 * function that is passed in. Never throws: returns null and the caller falls back to another engine.
 */
import { PALETTES, SCENE_TYPES, ICONS, parseMotionPlan, type MotionPlan } from "./plan.ts";

export type MotionChat = (p: { system: string; user: string }) => Promise<string>;

export interface MotionInput {
  idea: string;
  businessName?: string;
  language: string; // "hi"
  languageName: string; // "Hindi"
  totalSeconds: number; // wanted length, 12-45
  /** Facts the customer gave that must appear exactly (prices, offers, phone, address). */
  lockedFacts?: string[];
  /** What quality judges disliked in an earlier version. The writer must fix every point. */
  feedback?: string[];
  /** Researched facts with sources. When given, numbers and specifics may only come from here. */
  researchFacts?: string[];
}

/** About 2.5 spoken words per second, so a scene of N seconds gets about 2.5 x N words. */
export const WORDS_PER_SECOND = 2.5;

export function buildMotionPrompt(i: MotionInput): { system: string; user: string } {
  const secs = Math.min(45, Math.max(10, Math.round(i.totalSeconds)));
  const scenes = secs <= 16 ? "4 or 5" : secs <= 26 ? "5 or 6" : "6 to 8";
  return {
    system: [
      "You are the director of short vertical motion-graphics videos for small businesses (Instagram Reels, Shorts, TikTok).",
      "The video is drawn from a scene list: big animated text, simple flat illustrations, numbers, offers, quotes. No camera footage.",
      `LANGUAGE: write every visible text and every spoken line in ${i.languageName} (${i.language}). Picture descriptions stay in English.`,
      `LENGTH: about ${secs} seconds in ${scenes} scenes, each between 2 and 8 seconds.`,
      `VOICE: each scene has "say", the exact words a calm, warm voice speaks over it. Write natural spoken ${i.languageName}, short sentences, about ${WORDS_PER_SECOND} words per second of the scene (so a 4 second scene has about 10 words). Never longer than the scene: in English, Spanish and similar languages never more than 2.5 words per second (a 4 second scene: 10 words at most, not 14). In languages with long words (Malayalam, Tamil) fewer words are fine; keep each line short enough to say calmly in the scene.`,
      `SCENE TYPES: ${SCENE_TYPES.join(", ")}.`,
      "- title: the hook. First scene. kicker (small line), optional big (a huge number or word like 3 or 30%), heading.",
      "- tip: one point of a numbered list or a how-to. n (\"1\", \"2\"...) is required for tips and the numbers must run in order. For a single benefit that is not part of a list, use title or offer instead.",
      "- offer: a deal. kicker, big (like 30% OFF), heading, body, cta.",
      "- quote: a customer line. heading is the quote, body is who said it. Only if the customer gave a real quote.",
      "- stat: a number that counts up. kicker, big (like 4.8 or 2,300), heading, body. Only with a real figure from the customer.",
      "- outro: last scene. heading, brand (the business name), cta.",
      `ICONS (for tips): ${ICONS.join(", ")}. PALETTE: one of ${PALETTES.join(", ")}, chosen to fit the business and mood. accent is optional #rrggbb.`,
      "TEXT: keep on-screen text very short (heading up to 6 words, body up to 12 words). The spoken line can say more than the screen shows.",
      "FACTS: use only facts the customer gave. Do not turn a one-time offer into a recurring one (no \"every Friday\" unless the customer said so). Never invent prices, discounts, phone numbers, addresses, ratings, awards, names or quotes. If a fact is needed but missing, leave it out or speak in general terms.",
      "VISUAL: for every scene give \"visual\": one English sentence describing a simple flat vector illustration that matches the scene (a subject, in a simple setting). It must contain no text, letters, numbers, logos, brand names or real people's faces. Keep one consistent friendly style across all scenes.",
      "VARIETY: do not make every scene the same type. Open with a strong hook, end on a clear call to action.",
      "HOOK: the first scene must stop a scrolling viewer within two seconds with a concrete stake, a surprising question or a bold specific promise. Never open with only a greeting or a bare topic such as \"Are you buying a home?\".",
      "SUBSTANCE: every scene must give something specific and useful. Name the actual items (for example which costs, which documents) instead of saying \"other things\". No filler lines, no repeated ideas, and do not repeat the on-screen words in the spoken line.",
      "Return strict JSON only, no commentary:",
      '{"palette":"warm","accent":"#ff4b1f","scenes":[{"type":"title","seconds":3,"kicker":"","big":"","heading":"","body":"","n":"","icon":"","brand":"","cta":"","say":"","visual":""}]}',
      "Leave out fields a scene does not use.",
    ].join("\n"),
    user: [
      i.businessName ? `Business: ${i.businessName}` : "",
      `Idea: ${i.idea.slice(0, 1200)}`,
      i.lockedFacts?.length ? `Facts that must be used exactly as written: ${i.lockedFacts.join(" | ")}` : "",
      i.researchFacts?.length ? `Researched facts you may use. Numbers, rules and specifics must come ONLY from this list or from the facts above, never invented:\n- ${i.researchFacts.join("\n- ")}` : "Research found no facts for this topic: give only general, safe advice and no numbers, percentages or rules.",
      i.feedback?.length ? `An earlier version was rejected by quality judges. Fix every point, and keep what was good: ${i.feedback.join(" ; ").slice(0, 1500)}` : "",
    ].filter(Boolean).join("\n"),
  };
}

/** Reads the model answer into a safe MotionPlan, or null. */
export function parseMotionAnswer(text: string, language: string): MotionPlan | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const raw = JSON.parse(text.slice(a, b + 1));
    const plan = parseMotionPlan({ ...raw, language }, language);
    if (!plan) return null;
    // The brand always shows the real business name on the closing card.
    return plan;
  } catch { return null; }
}

/** Spoken words per second of each scene, so the caller can see if a line is too long for its scene. */
export function paceReport(plan: MotionPlan): Array<{ index: number; seconds: number; words: number; wps: number }> {
  return plan.scenes.map((s, index) => {
    const words = (s.say ?? "").split(/\s+/).filter(Boolean).length;
    return { index, seconds: s.seconds, words, wps: Math.round((words / s.seconds) * 100) / 100 };
  });
}

export function createMotionWriter(chat: MotionChat, log: (m: string) => void = () => {}) {
  return async (input: MotionInput): Promise<MotionPlan | null> => {
    try {
      const text = await chat(buildMotionPrompt(input));
      const plan = parseMotionAnswer(text, input.language);
      if (!plan) log(`motion_writer_unusable_answer: starts "${text.slice(0, 160).replace(/\s+/g, " ")}" ... ends "${text.slice(-120).replace(/\s+/g, " ")}" (${text.length} characters)`);
      return plan;
    } catch (e) {
      log(`motion_writer_failed: ${e instanceof Error ? e.message : "unknown"}`);
      return null;
    }
  };
}
