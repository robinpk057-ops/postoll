// Motion engine: the scene list the Director writes and the checks that keep it safe to draw.
// Nothing here calls a video model. The scenes are drawn by our own renderer (see html.ts).
import { hasUnsupportedScript } from "../scripts.ts";

export const SCENE_TYPES = ["title", "tip", "offer", "quote", "stat", "outro"] as const;
export type SceneType = (typeof SCENE_TYPES)[number];
export const ICONS = ["calculator", "document", "pin", "star", "heart", "clock", "check", "bag", "phone", "sparkle"] as const;
export type IconName = (typeof ICONS)[number];
export const PALETTES = ["warm", "midnight", "fresh", "bold", "royal"] as const;
export type PaletteId = (typeof PALETTES)[number];

export interface MotionScene {
  type: SceneType;
  /** Seconds on screen. Filled from the voiceover timing later; until then taken from the plan. */
  seconds: number;
  /** Small line above the heading (title, offer) */
  kicker?: string;
  /** Main heading. For "title", a leading number or word to make huge can go in `big`. */
  heading?: string;
  big?: string;
  /** Supporting line */
  body?: string;
  /** Tip number shown in the badge ("1", "2"...) */
  n?: string;
  icon?: IconName;
  /** Outro: brand name and call to action */
  brand?: string;
  cta?: string;
  /** The words the voice says over this scene, in the customer's language (about 2.5 words per second). */
  say?: string;
  /** English description of the flat illustration for this scene. Never contains text or logos. */
  visual?: string;
  /** Filled later by our own code: seconds from scene start at which each spoken word begins. */
  wordStarts?: number[];
  /** Filled later: address of the generated picture. */
  image?: string;
}

export interface MotionPlan {
  language: string; // "hi", "ml", "en"...
  rtl: boolean;
  palette: PaletteId;
  accent?: string; // optional #rrggbb
  scenes: MotionScene[];
  /** One spoken line per scene, in the customer's language (voice-over). Optional. */
  narration?: string[];
}

const RTL = new Set(["ar", "he", "fa", "ur"]);
export const isRtl = (language: string) => RTL.has(language.toLowerCase().split("-")[0]);

const MIN_SCENE = 1.5, MAX_SCENE = 9, MIN_TOTAL = 6, MAX_TOTAL = 45, MAX_SCENES = 8;
const clip = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\s+/g, " ").trim().slice(0, max);
  // Text we cannot draw correctly (CJK, Thai...) is dropped instead of drawn wrong.
  if (!t || hasUnsupportedScript(t)) return undefined;
  return t;
};

/** Turns whatever the Director wrote into a safe, drawable plan. Returns null when nothing usable. */
export function parseMotionPlan(raw: unknown, fallbackLanguage = "en"): MotionPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const list = Array.isArray(r.scenes) ? r.scenes : [];
  const scenes: MotionScene[] = [];
  for (const s of list.slice(0, MAX_SCENES)) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const type = SCENE_TYPES.find((t) => t === o.type);
    if (!type) continue;
    const seconds = Math.min(MAX_SCENE, Math.max(MIN_SCENE, Number(o.seconds) || 4));
    const icon = ICONS.find((i) => i === o.icon);
    const scene: MotionScene = {
      type, seconds,
      kicker: clip(o.kicker, 60), heading: clip(o.heading, 70), big: clip(o.big, 12), body: clip(o.body, 110),
      n: clip(o.n, 3), brand: clip(o.brand, 40), cta: clip(o.cta, 50), say: clip(o.say, 240),
      visual: typeof o.visual === "string" ? o.visual.replace(/\s+/g, " ").trim().slice(0, 240) || undefined : undefined,
      ...(icon ? { icon } : {}),
    };
    // A scene with nothing to show is dropped.
    if (!(scene.heading || scene.big || scene.body || scene.brand)) continue;
    scenes.push(scene);
  }
  if (scenes.length < 2) return null;
  // Keep the total inside the allowed length by scaling all scenes together.
  const total = scenes.reduce((a, s) => a + s.seconds, 0);
  const target = Math.min(MAX_TOTAL, Math.max(MIN_TOTAL, total));
  if (Math.abs(target - total) > 0.01) {
    const round = target < total ? Math.floor : Math.ceil; // never end up past the limit by a rounding hair
    for (const s of scenes) s.seconds = round(s.seconds * (target / total) * 100) / 100;
  }
  const language = typeof r.language === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(r.language) ? r.language : fallbackLanguage;
  const palette = PALETTES.find((p) => p === r.palette) ?? "warm";
  const accent = typeof r.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(r.accent) ? r.accent : undefined;
  const narration = Array.isArray(r.narration)
    ? r.narration.map((n) => clip(n, 220) ?? "").slice(0, scenes.length)
    : undefined;
  return { language, rtl: isRtl(language), palette, ...(accent ? { accent } : {}), scenes, ...(narration?.some(Boolean) ? { narration } : {}) };
}

export const planSeconds = (p: MotionPlan) => Math.round(p.scenes.reduce((a, s) => a + s.seconds, 0) * 100) / 100;
