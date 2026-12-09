/**
 * Script writer: asks a cheap text model for the story and shot list, as JSON.
 * Parsing and tidying are pure and tested; the network call is injected.
 */
import type { PlanRequest, PlannedShot, ScriptWriter, WrittenScript } from "./planner";

const MIN_SHOT = 4;
const MAX_SHOT = 10;

export function buildPrompt(req: PlanRequest, feedback?: string[]): { system: string; user: string } {
  const facts = req.facts.map((f) => `- ${f.kind}: ${f.value}`).join("\n") || "(none)";
  const system = [
    "You write short-form vertical video scripts as strict JSON. No markdown, no commentary.",
    `Total length: exactly ${req.totalSeconds} seconds. Each shot is ${MIN_SHOT}-${MAX_SHOT} seconds. The shot seconds add up to the total.`,
    "Each shot has: prompt (what the camera sees: subject, action, camera move, light; no words, signs, logos or writing in the scene), seconds, overlayText (optional short on-screen words, max 6 words; a closing quote may use up to 9), referenceIndex (optional: use a number 0.. when the shot should start from one of the user's real photos)).",
    "ANGLES: one shot may contain up to three quick angle changes inside the same clip, written in order and separated by 'Hard cut to', for example 'Macro of milk swirling into iced coffee. Hard cut to a wide push-in through the cafe.' Keep the same subject, light and place in every angle. Use this to make the video feel edited with real cuts.",
    "FACTS BELOW ARE LOCKED. Copy them letter for letter, with the same spelling, capitals and digits. Never translate, shorten or 'fix' them. Do not invent names, addresses, phone numbers, prices or claims.",
    "Open with a hook in the first shot. End with a clear closing beat. Vary the shots (close-up, wide, movement).",
    req.voiceMode === "narrator" ? "Also write narration: one continuous script of about 2.5 words per second, matching the total length." : "Do not write narration.",
    "musicMood: 3 to 8 words describing the instrumental background music (genre, mood, tempo). No artist or song names.",
    'Return: {"title": string, "caption": string, "musicMood": string, "narration"?: string, "shots": [{"prompt": string, "seconds": number, "overlayText"?: string, "referenceIndex"?: number}]}',
    "REAL PHOTOS are only starting frames, never shown as stills. Use each real photo as the starting frame of an AI shot (referenceIndex) and describe the motion that follows from that same place: the camera move and the action. Pick the photo that matches where the action happens (inside photo for inside action, dish photo for the dish). EVERY shot that shows a person must start from a place photo so people appear in the real place, never in an invented setting. If no place photo exists, keep the person out of the scene or show only hands. Do not use motion \"photo\".",
  ].join("\n");
  const user = [
    `Style: ${req.style}`,
    `Idea: ${req.idea}`,
    `Real photos available: ${req.referenceImages}`,
    req.assetBrief ? `About the photos:\n${req.assetBrief}` : "",
    "Locked facts:",
    facts,
    feedback?.length ? `Fix these problems from the last attempt:\n${feedback.map((f) => `- ${f}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
  return { system, user };
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("script_not_json");
  return JSON.parse(text.slice(start, end + 1));
}

/** Validates the model output and makes shot lengths add up to exactly the requested total. */
export function parseScript(text: string, req: PlanRequest): WrittenScript {
  const raw = extractJson(text) as Record<string, unknown>;
  const shotsRaw = Array.isArray(raw.shots) ? raw.shots : [];
  if (!shotsRaw.length) throw new Error("script_has_no_shots");

  const shots: PlannedShot[] = shotsRaw.slice(0, 12).map((s) => {
    const o = (s ?? {}) as Record<string, unknown>;
    const prompt = typeof o.prompt === "string" ? o.prompt.trim() : "";
    if (!prompt) throw new Error("shot_without_prompt");
    const sec = Math.round(Number(o.seconds));
    const shot: PlannedShot = { prompt, seconds: Number.isFinite(sec) ? Math.min(MAX_SHOT, Math.max(MIN_SHOT, sec)) : MIN_SHOT };
    if (typeof o.overlayText === "string" && o.overlayText.trim()) shot.overlayText = o.overlayText.trim();
    const ri = Number(o.referenceIndex);
    if (Number.isInteger(ri) && ri >= 0 && ri < req.referenceImages) shot.referenceIndex = ri;
    return shot;
  });

  // Make the shots add up to exactly the requested length.
  let diff = Math.round(req.totalSeconds) - shots.reduce((a, s) => a + s.seconds, 0);
  for (let i = shots.length - 1; diff !== 0 && i >= 0; i--) {
    const room = diff > 0 ? MAX_SHOT - shots[i].seconds : MIN_SHOT - shots[i].seconds;
    const step = diff > 0 ? Math.min(diff, room) : Math.max(diff, room);
    shots[i].seconds += step;
    diff -= step;
  }
  if (diff !== 0) throw new Error("script_length_mismatch");

  return {
    title: typeof raw.title === "string" ? raw.title.trim() : "",
    caption: typeof raw.caption === "string" ? raw.caption.trim() : "",
    musicMood: typeof raw.musicMood === "string" ? raw.musicMood.replace(/[^\p{L}\p{N}\s,'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100) || undefined : undefined,
    narration: req.voiceMode === "narrator" && typeof raw.narration === "string" ? raw.narration.trim() : undefined,
    shots,
  };
}

export type ChatFn = (p: { system: string; user: string }) => Promise<string>;

export function createScriptWriter(chat: ChatFn): ScriptWriter {
  return async (req, feedback) => parseScript(await chat(buildPrompt(req, feedback)), req);
}
