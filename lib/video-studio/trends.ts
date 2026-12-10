/**
 * Trend templates: the creative layer that decides WHAT KIND of video this is before any
 * script is written. Each template fixes the scene plan, the text rule and whether the brand
 * name gets an animated letter reveal. Every template lists the kinds of business it suits, so
 * a style is never placed on the wrong content. The planner rotates them by seed so every day is
 * a different trend. Pure code: no I/O. Refresh this list from market research regularly.
 * (Dec 2026 research: POV, hands-only ASMR, phone-first cinematic, flat-lay, UGC, documentary.)
 */
import { OFFER_RE, hash, type ContentKind, type Tone } from "./style-library";

export type TextMode = "none" | "quote" | "bold";
type Fit = ContentKind[] | "*";

export interface Trend {
  id: string;
  label: string;
  /** Style packs this trend suits ("*" = any). Used when no content kind is known. */
  packs: string[];
  /** Content kinds this trend suits. */
  kinds: Fit;
  /** none = no words on the picture; quote = only one closing line; bold = a short headline per scene. */
  textMode: TextMode;
  /** The editor animates the brand name letter by letter on the closing card. */
  letters: boolean;
  /** Feeling of the video; picks fonts, looks and rhythms that match it. */
  tone?: Tone;
  /** Instructions for the script writer: scene plan and camera language. */
  brief: string;
}

const FOOD: ContentKind[] = ["cafe", "restaurant", "bakery"];

export const TRENDS: Trend[] = [
  { id: "asmr-macro", label: "ASMR macro", packs: ["food", "wellness", "*"], kinds: [...FOOD, "beauty", "wellness", "general"], textMode: "none", letters: true,
    brief: "ASMR macro style: 4 to 6 scenes of close sensory details (pour, steam, bubbles, ice, crumbs, a sizzle). Satisfying slow-motion, crisp light, no people's faces. Every scene is a different detail. End on the finished product." },
  { id: "whip-pan-journey", label: "Whip-pan journey", packs: ["food", "*"], kinds: [...FOOD, "nightlife", "fashion", "general"], textMode: "none", letters: true,
    brief: "Whip-pan journey: 5 scenes linked by fast whip-pans, from the street sign, through the door, to the counter, the making, and the finished product in a hand. Each scene begins with camera motion blur so the cut hides in the pan." },
  { id: "pov-hands", label: "POV hands", packs: ["food", "tech", "*"], kinds: [...FOOD, "tech", "beauty", "home_services", "general"], textMode: "none", letters: true,
    brief: "First-person POV: only hands and the product, 4 to 6 scenes (reach, make, pour or assemble, lift, first taste or first use). Close camera, natural shake, no faces." },
  { id: "speed-ramp", label: "Speed ramp", packs: ["fitness", "food", "*"], kinds: ["fitness", "restaurant", "auto", "nightlife", "kids"], textMode: "bold", letters: true,
    brief: "Speed-ramp energy: fast action scenes that slow down at the peak moment (splash, jump, bite, impact) and snap back. 5 scenes, strong low and high angles, big movement." },
  { id: "match-cut", label: "Match cut", packs: ["luxury", "food", "*"], kinds: ["jewellery", "fashion", "cafe", "restaurant", "beauty", "property"], textMode: "none", letters: true,
    brief: "Match-cut flow: each scene ends on a shape or motion that the next scene starts with (a round cup top to a round lamp, a pour to a river, a swirl to a spiral). 5 scenes, smooth elegant moves." },
  { id: "storefront-reveal", label: "Storefront reveal", packs: ["food", "luxury", "*"], kinds: [...FOOD, "fashion", "jewellery", "beauty", "auto", "home_services", "general"], textMode: "quote", letters: true,
    brief: "Storefront reveal: scene 1 the real shop front or sign (start from the place photo), then the inside, the making, the product close-up, and a closing mood shot. 5 scenes with a clear place-to-product story." },
  { id: "cinematic-quiet", label: "Cinematic quiet", packs: ["luxury", "wellness", "*"], kinds: ["jewellery", "wellness", "property", "fashion", "cafe", "clinic", "beauty"], textMode: "quote", letters: true,
    brief: "Cinematic and quiet: 4 slow, beautiful scenes with golden light and gentle camera moves, then a calm closing shot. Elegant and minimal." },

  // New in this release.
  { id: "product-reveal", label: "Product reveal", packs: ["luxury", "*"], kinds: ["fashion", "jewellery", "beauty", "tech", "auto", "bakery", "general"], textMode: "quote", letters: true,
    brief: "Hero product reveal: 5 scenes. The product emerges from shadow or soft light, a slow rotating hero angle, a macro on its best detail (texture, stitching, sparkle, finish), the product being used or worn, and a clean closing hero shot. Smooth controlled camera, no people's faces." },
  { id: "flat-lay-reveal", label: "Flat-lay reveal", packs: ["food", "luxury", "*"], kinds: [...FOOD, "fashion", "beauty", "wellness", "general"], textMode: "none", letters: true,
    brief: "Top-down flat-lay: 4 to 5 scenes, each from directly above on a clean surface in soft window light. Items are placed or poured into frame one by one by hands, building up to the full arrangement. Calm, tidy, satisfying." },
  { id: "golden-hour-lifestyle", label: "Golden-hour lifestyle", packs: ["*"], kinds: ["cafe", "property", "wellness", "fashion", "beauty", "restaurant", "general"], textMode: "quote", letters: true,
    brief: "Golden-hour lifestyle: 4 to 5 warm scenes with low sun, lens glow and gentle handheld movement, showing the place or product as part of a good day. Relaxed, aspirational, shot like a phone-first cinematic reel." },
  { id: "walkthrough-glide", label: "Smooth walkthrough", packs: ["*"], kinds: ["property", "wellness", "clinic", "auto", "fitness", "fashion", "jewellery"], textMode: "quote", letters: true,
    brief: "Smooth walkthrough: 4 to 5 scenes of a slow gliding camera moving forward through the space (entrance, main area, a detail, the best view, a closing wide shot). Steady gimbal feel, clean light, no people's faces." },
  { id: "before-after", label: "Before and after", packs: ["*"], kinds: ["beauty", "home_services", "auto", "property", "fitness"], textMode: "bold", letters: true,
    brief: "Transformation: 4 scenes. A plain 'before' state, the work in progress as close action shots, the finished 'after' state, and a closing hero shot. Same camera angle for before and after so the change is obvious. Never show real people's medical or body results." },
  { id: "process-steps", label: "Step by step", packs: ["*"], kinds: [...FOOD, "beauty", "home_services", "auto", "education", "wellness", "general"], textMode: "bold", letters: true,
    brief: "Step by step: 4 to 5 scenes, one clear step each (prepare, start, the key action, finishing touch, the result). Close, readable action, one idea per scene, so each scene can carry a short two-word label." },
  { id: "behind-the-scenes", label: "Behind the scenes", packs: ["food", "*"], kinds: [...FOOD, "beauty", "fashion", "home_services", "auto", "fitness", "general"], textMode: "quote", letters: true,
    brief: "Behind the scenes: 4 to 5 handheld scenes that feel authentic and unscripted, from opening up in the morning, preparing, the craft in action, a small human moment (hands only), to the first customer-ready result. Natural light, slight shake, lived-in details." },
  { id: "unboxing-pov", label: "Unboxing POV", packs: ["tech", "*"], kinds: ["tech", "fashion", "jewellery", "beauty", "bakery", "kids", "general"], textMode: "none", letters: true,
    brief: "First-person unboxing: 4 to 5 scenes from the hands' point of view (closed box on a table, hands opening it, the first look inside, lifting the product out, a close admiring look). Tactile sounds, no faces, soft top light." },
  { id: "neon-night", label: "Neon night", packs: ["tech", "*"], kinds: ["nightlife", "restaurant", "auto", "tech", "fitness"], textMode: "bold", letters: true,
    brief: "Neon night: 5 scenes after dark with coloured light (pink, blue, amber), reflections on wet or glossy surfaces, steam and smoke, slow push-ins and quick lateral moves. Moody, high contrast, energetic." },
  { id: "hype-cuts", label: "Hype cuts", packs: ["fitness", "*"], kinds: ["fitness", "nightlife", "auto", "fashion", "restaurant", "kids"], textMode: "bold", letters: true,
    brief: "Hype cuts: 6 very short scenes with strong action and impact (a lift, a slam, a splash, a spin), each from a different bold angle, camera punching in on every beat. Raw, loud, high-energy, ends on a held hero pose or product." },
  { id: "problem-solution", label: "Problem and solution", packs: ["tech", "*"], kinds: ["tech", "home_services", "clinic", "education", "auto", "property"], textMode: "bold", letters: true,
    brief: "Problem and solution: 4 scenes. A relatable annoyance shown visually (a mess, a stuck gadget, a long queue), a turning point where the solution arrives, the solution working smoothly, and a clean calm closing shot. Hands and objects only, no faces." },
  { id: "tips-explainer", label: "Quick tips", packs: ["tech", "*"], kinds: ["education", "clinic", "tech", "wellness", "fitness", "home_services", "property"], textMode: "bold", letters: true,
    brief: "Quick tips: 4 scenes, each showing one simple idea visually with a clean uncluttered setup and a steady camera, so each scene can carry one short label. A clear opening scene, three tip scenes, then a calm closing shot." },
  { id: "lofi-diary", label: "Lo-fi diary", packs: ["food", "*"], kinds: [...FOOD, "beauty", "fashion", "kids", "wellness", "general"], textMode: "none", letters: true,
    brief: "Lo-fi diary: 5 casual handheld moments like a friend filmed them on a phone (steam from a cup, a hand turning a page, sunlight on a table, a quick close-up of the food or product, a happy detail). Natural light, soft shake, warm and personal." },
  { id: "slow-wellness", label: "Slow wellness", packs: ["wellness", "*"], kinds: ["wellness", "beauty", "clinic"], textMode: "quote", letters: true,
    brief: "Slow wellness: 4 scenes with soft diffused light and slow moves (water ripples, steam, fabric, hands, plants), long calm shots, a gentle pull-back at the end. Quiet, breathable, never rushed." },
  { id: "playful-pop", label: "Playful pop", packs: ["kids", "*"], kinds: ["kids", "bakery", "cafe", "education"], textMode: "bold", letters: true,
    brief: "Playful pop: 5 bright, bouncy scenes with saturated colours, simple props, quick pops and bounces, and cheerful close-ups of toys, treats or crafts. Fun, fast and friendly, no scary or dark moments." },
  { id: "offer-countdown", label: "Offer countdown", packs: ["*"], kinds: "*", textMode: "bold", letters: true,
    brief: "Offer promo: 4 to 5 scenes that sell the offer. A strong attention-grabbing opening of the product at its best, two quick appetising or useful detail shots, a happy 'enjoying it' moment (hands only), and a bold closing product shot. Quick punchy cuts; each scene carries one short, large label." },
];

const TREND_TONE: Record<string, Tone> = {
  "asmr-macro": "neutral", "whip-pan-journey": "energetic", "pov-hands": "neutral", "speed-ramp": "energetic", "match-cut": "calm", "storefront-reveal": "neutral",
  "cinematic-quiet": "calm", "product-reveal": "calm", "flat-lay-reveal": "calm", "golden-hour-lifestyle": "calm", "walkthrough-glide": "calm", "before-after": "neutral",
  "process-steps": "neutral", "behind-the-scenes": "neutral", "unboxing-pov": "neutral", "neon-night": "energetic", "hype-cuts": "energetic", "problem-solution": "neutral",
  "tips-explainer": "neutral", "lofi-diary": "neutral", "slow-wellness": "calm", "playful-pop": "playful", "offer-countdown": "energetic",
};
for (const t of TRENDS) t.tone = TREND_TONE[t.id] ?? "neutral";

/** Same seed gives the same trend; different seeds rotate through the ones that suit the content. Recent ones are skipped. */
export function pickTrend(stylePack: string, seed: string, recent: string[] = [], kind?: ContentKind, idea?: string): Trend {
  // An offer or launch idea always gets the offer template, whatever the business.
  if (idea && OFFER_RE.test(idea)) {
    const offer = TRENDS.find((t) => t.id === "offer-countdown");
    if (offer && !recent.includes(offer.id)) return offer;
  }
  const byKind = kind ? TRENDS.filter((t) => t.id !== "offer-countdown" && (t.kinds === "*" || t.kinds.includes(kind))) : [];
  const byPack = TRENDS.filter((t) => t.id !== "offer-countdown" && (t.packs.includes(stylePack) || t.packs.includes("*")));
  const fits = byKind.length ? byKind : byPack;
  const fresh = fits.filter((t) => !recent.includes(t.id));
  const pool = fresh.length ? fresh : fits;
  return pool[hash(seed) % pool.length];
}

/** The closing line the owner asked for in the idea, like "Finish with a coffee quote: Every sip is a small beginning." */
export function extractQuote(idea: string): string | null {
  const m = idea.match(/\b(?:quote|tagline|slogan|closing line)\s*:\s*([\s\S]+?)\s*$/i);
  if (!m) return null;
  const q = m[1].replace(/^["'\u201c]+|["'\u201d]+$/g, "").replace(/\.$/, "").trim();
  return q && q.length <= 90 ? q : null;
}

/** The text rule for this video: a quote asked for in the idea always wins over "none". */
export function textModeFor(trend: Trend, idea: string): TextMode {
  if (trend.textMode === "none" && /\b(quote|tagline|slogan|caption line)\b/i.test(idea)) return "quote";
  return trend.textMode;
}
