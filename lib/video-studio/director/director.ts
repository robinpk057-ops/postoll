/**
 * The AI Director. One call per video: given the business, the idea, what trend research and
 * any reference video say, it decides the concept, hook, story beats and every style choice,
 * from the real library only. It never throws: on any failure the video gets the seeded pick.
 * The model call is injected, so it works with Claude through Anthropic directly or OpenRouter.
 */
import { capabilityBrief } from "./capabilities";
import { humanFeelBrief } from "./human-feel";
import { allowedFor, parseBrief, type DirectorBrief, type FallbackPick } from "./brief";
import type { ContentKind } from "../style-library";

export interface DirectorInput {
  idea: string;
  kind: ContentKind;
  businessName?: string;
  totalSeconds: number;
  hasRealPhotos: boolean;
  /** Notes from weekly trend research for this kind of business (newest first). */
  trendNotes?: string[];
  /** Notes from analysing the user's reference video, if any. */
  referenceNotes?: string;
  /** Combinations used in this business's last videos, so the Director avoids repeating them. */
  recent?: { trend?: string[]; look?: string[]; type?: string[]; music?: string[] };
  fallback: FallbackPick;
}

export type DirectorChat = (p: { system: string; user: string }) => Promise<string>;

export function buildDirectorPrompt(i: DirectorInput): { system: string; user: string } {
  const a = allowedFor(i.kind);
  const system = [
    "You are the creative director of a short-form video studio for small businesses. You decide the concept and the style; other tools make the footage and the edit.",
    "Think like a professional editor: what stops the scroll, what the story is, what the viewer should feel, and what would make this video clearly better than a generic AI video. Return strict JSON only.",
    "You may choose ONLY from these ids (they are the styles that suit this kind of business):",
    `trend: ${a.trend.join(", ")}`,
    `look: ${a.look.join(", ")}`,
    `type: ${a.type.join(", ")}`,
    `rhythm: ${a.rhythm.join(", ")}`,
    `music: ${a.music.join(", ")}`,
    "What the editor can really do today:",
    capabilityBrief(),
    "Rules for a video that does not feel AI-made:",
    humanFeelBrief(),
    "Never copy a reference's footage, text, logos or music; take only the idea. Never invent facts about the business.",
    "On-screen words are added later by the editor, never filmed. So 'avoid' and 'humanFeel' describe only what the camera sees and hears; never write rules about text, captions or quotes there, and keep any closing quote line the owner asked for. Keep every shot beat to 2 or 3 seconds (a longer hold costs about twice as much and slows the hook) unless the owner asked for a long hold. One shot is one single action filmed in one take: never write 'quick cuts', 'hard cut to' or several scenes inside one shot, because the video model then invents a different burger for each. For food, follow the dish in true order (raw patty, flipped, cheese, bun and toppings stacked, pressed, served) and never show the finished dish before the stacking shots. Never put text, titles, captions, letters or text graphics inside any shot or story beat: the camera must see none, and a shot that asks for one gets garbled letters.",
    "LANGUAGE: find the language the owner wrote the idea in, or the language they asked for (for example 'make it in Malayalam'). Words that viewers read or hear (title, post caption, on-screen text, narration) must be in that language. Your own notes (concept, hook, story, humanFeel, avoid) stay in English, and so do the camera descriptions for the video tools. If no language is clear, use English.",
    "ENGINE: choose how this video is best made. footage = AI video clips of real-looking scenes (food, places, products, people). motion = animated graphics drawn by code, with kinetic text, cards and icons (tips, how-tos, explainers, quotes, lists, news, offers). cartoon = illustrated characters and a story. photo-motion = the owner's real photos brought to life (only when photos exist). mixed = more than one. Choose by what the idea needs, never by whether photos exist. Always give your honest best choice and one line why, even if that engine is not built yet: the studio falls back to footage by itself when it has to, so never pick footage just because it exists. Write the story so footage can still carry it as well as possible.",
    'Return: {"concept": string, "hook": string, "story": string[], "language": "en", "languageName": "English", "engine": "footage", "engineReason": string, "trend": id, "look": id, "type": id, "rhythm": id, "music": id, "humanFeel": string[], "avoid": string[]}',
    "concept: one sentence. hook: what the first second shows and sounds like. story: 3 to 6 beats. humanFeel: the concrete choices you made so it feels filmed by a person. avoid: what NOT to show.",
  ].join("\n");
  const user = [
    `Business kind: ${i.kind}${i.businessName ? ` (${i.businessName})` : ""}`,
    `Idea from the owner: ${i.idea}`,
    `Length: ${i.totalSeconds} seconds. Real photos available: ${i.hasRealPhotos ? "yes" : "no"}.`,
    i.trendNotes?.length ? `Current trend research:\n${i.trendNotes.slice(0, 6).map((n) => `- ${n}`).join("\n")}` : "",
    i.referenceNotes ? `Reference video study:\n${i.referenceNotes}` : "",
    i.recent ? `Recently used (avoid repeating): ${JSON.stringify(i.recent)}` : "",
  ].filter(Boolean).join("\n");
  return { system, user };
}

export function createDirector(chat: DirectorChat, log: (m: string) => void = () => {}) {
  let lastError: string | undefined;
  async function direct(input: DirectorInput): Promise<DirectorBrief | null> {
    lastError = undefined;
    // Two tries: a model can occasionally return an empty or cut-off answer.
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const text = await chat(buildDirectorPrompt(input));
        return parseBrief(text, allowedFor(input.kind), input.fallback);
      } catch (e) {
        lastError = `attempt ${attempt}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200);
        log(`director_failed: ${lastError}`);
      }
    }
    return null;
  }
  return Object.assign(direct, { error: (): string | undefined => lastError });
}
