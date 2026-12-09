/**
 * Edit recipes: how a video is cut, by kind of content. A recipe sets the cut rhythm, which
 * transitions are used and how hard the camera punches in. The same job always gets the same
 * edit (seeded by the job id), but different jobs get different shuffles, so videos do not all
 * look alike. Pure code: no I/O.
 */
import type { TransitionKind } from "./edit-plan";

export interface EditRecipe {
  id: string;
  /** Length range of one cut, in seconds. */
  cutSec: [number, number];
  /** A real-photo cutaway is inserted after this many cuts (0 = never). */
  cutawayEvery: number;
  cutawaySec: [number, number];
  /** Transitions between different scenes. */
  transitions: TransitionKind[];
  transitionSec: [number, number];
  /** Zoom factor range for a punch-in cut. */
  punch: [number, number];
  /** Length of one cut in beats, when the music tempo is known. */
  cutBeats: [number, number];
  /** Use a quick white flash on strong beats (every 4th beat) at scene changes. */
  flash: boolean;
}

export const RECIPES: Record<string, EditRecipe> = {
  // Street food, cafes, restaurants: quick cuts, slides and zoom punches.
  "fast-food": { id: "fast-food", cutSec: [0.8, 1.4], cutawayEvery: 3, cutawaySec: [0.8, 1.2], transitions: ["slideleft", "slideright", "wiperight", "wipeleft", "smoothleft", "circleopen", "slideup"], transitionSec: [0.12, 0.22], punch: [1.22, 1.4], cutBeats: [2, 3], flash: true },
  // Gym, sport, tech launches: very fast, hard rhythm.
  energetic: { id: "energetic", cutSec: [0.5, 1.0], cutawayEvery: 2, cutawaySec: [0.5, 0.9], transitions: ["slideleft", "slideright", "wipeleft", "wiperight", "pixelize", "hblur"], transitionSec: [0.1, 0.18], punch: [1.25, 1.45], cutBeats: [1, 2], flash: true },
  // Luxury, wellness: slower, soft transitions.
  "calm-premium": { id: "calm-premium", cutSec: [2.0, 3.2], cutawayEvery: 2, cutawaySec: [1.6, 2.4], transitions: ["fade", "dissolve", "fadeblack", "smoothleft"], transitionSec: [0.4, 0.7], punch: [1.08, 1.16], cutBeats: [4, 6], flash: false },
  // Brand stories: medium rhythm.
  story: { id: "story", cutSec: [1.4, 2.4], cutawayEvery: 3, cutawaySec: [1.2, 1.8], transitions: ["fade", "smoothleft", "smoothright", "slideleft", "dissolve"], transitionSec: [0.2, 0.4], punch: [1.14, 1.26], cutBeats: [2, 4], flash: false },
};

const PACK_RECIPE: Record<string, string> = {
  food: "fast-food", kids: "fast-food", fitness: "energetic", tech: "energetic", luxury: "calm-premium", wellness: "calm-premium",
};

export function pickRecipe(stylePack: string | undefined): EditRecipe {
  return RECIPES[PACK_RECIPE[stylePack ?? ""] ?? "story"];
}

/** Small seeded random generator: same seed, same numbers. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
