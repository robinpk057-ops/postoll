/**
 * One reference picture of the finished dish. The video model draws every shot on its own, so the
 * burger changes from shot to shot. The "finished dish" shots all start from this one picture, so they
 * show the same dish. Pure helpers only: no AI, no network.
 */
export const HERO_KINDS = ["cafe", "restaurant", "bakery"] as const;

const HERO_WORDS = /\b(finished|hero|final|plated|served|assembled|top (sesame |brioche )?bun|bun top|crown|pressed? (down|the burger))\b/i;

export interface HeroShotLike {
  prompt: string;
  referenceIndex?: number;
  motion?: string;
}

/**
 * The shots from the first finished-dish shot onward (at most three, never the first shot, never one that
 * already has a real photo), so the dish looks the same in every shot after it is built.
 */
export function heroShotIndexes(shots: HeroShotLike[]): number[] {
  const first = shots.findIndex((s, i) => i > 0 && s.referenceIndex === undefined && s.motion !== "photo" && HERO_WORDS.test(s.prompt));
  if (first < 0) return [];
  const out: number[] = [];
  for (let i = first; i < shots.length && out.length < 3; i++) {
    if (shots[i].referenceIndex !== undefined || shots[i].motion === "photo") continue;
    out.push(i);
  }
  return out;
}

/**
 * The opening shots (the first two, never one in the hero list or with a real photo): they start from one
 * opening picture, so the grill or surface and the raw food look the same across them.
 */
export function openerShotIndexes(shots: HeroShotLike[], heroIdx: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < shots.length && i < 2; i++) {
    if (heroIdx.includes(i) || shots[i].referenceIndex !== undefined || shots[i].motion === "photo") continue;
    out.push(i);
  }
  return out;
}

/** The picture prompt: the shot's own description as a still photograph, with no text of any kind. */
export function heroImagePrompt(shotPrompt: string): string {
  const cleaned = shotPrompt
    .replace(/No text[^.]*\./gi, "")
    .replace(/\b(slow push-in|push-in|whip-?pan|speed[- ]ramp\w*|hard cut|match cut|handheld sway|camera pushes in)[^.]*\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return `Photorealistic vertical 9:16 food photograph, a single still frame: ${cleaned} Natural light, shallow depth of field, real kitchen details, slightly imperfect and appetising. No text, no logos, no signs, no writing, no packaging print.`;
}
