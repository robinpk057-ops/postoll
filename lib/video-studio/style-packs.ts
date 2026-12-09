/**
 * Style packs: one look per kind of video, so colours, grade and music always
 * match the footage (warm gold for food, cool cyan for tech, and so on).
 * Pure data plus a deterministic picker; a user's brand colour can override the accent.
 */
export interface StylePack {
  id: string;
  label: string;
  /** Headline highlight, caption highlight and end-card name colour, as RRGGBB. */
  accent: string;
  /** End card background, RRGGBB. */
  endCardBg: string;
  /** ffmpeg colour grade filter chain. */
  grade: string;
  /** Added to the music request so the track fits the look. */
  musicHint: string;
  /** Words in the user's idea or style that point to this pack. */
  keywords: string[];
}

const SHARPEN = "unsharp=5:5:0.5:5:5:0.0";

export const STYLE_PACKS: Record<string, StylePack> = {
  food: {
    id: "food", label: "Food and restaurant", accent: "FFB020", endCardBg: "1a110a",
    grade: `eq=contrast=1.08:saturation=1.22:gamma=0.97,colorbalance=rs=0.05:bs=-0.05,${SHARPEN},vignette=PI/6`,
    musicHint: "warm, appetising, upbeat acoustic groove with light percussion",
    keywords: ["food", "restaurant", "biryani", "cafe", "coffee", "dish", "menu", "chef", "bakery", "kitchen", "pizza", "burger", "dessert", "meal"],
  },
  tech: {
    id: "tech", label: "Tech and business", accent: "00C8FF", endCardBg: "0b1220",
    grade: `eq=contrast=1.08:saturation=1.1:gamma=0.98,colorbalance=rs=-0.04:bs=0.05,${SHARPEN},vignette=PI/6`,
    musicHint: "modern, confident electronic pulse, clean and driving",
    keywords: ["tech", "software", "app", "startup", "saas", "ai", "business", "finance", "product launch", "gadget", "brand story", "company"],
  },
  luxury: {
    id: "luxury", label: "Luxury and fashion", accent: "E6C068", endCardBg: "0c0c0c",
    grade: `eq=contrast=1.12:saturation=0.95:gamma=0.96,${SHARPEN},vignette=PI/5`,
    musicHint: "elegant, slow cinematic groove with soft strings and deep bass",
    keywords: ["luxury", "fashion", "jewellery", "jewelry", "watch", "perfume", "premium", "boutique", "couture"],
  },
  fitness: {
    id: "fitness", label: "Fitness and sport", accent: "FF4D2E", endCardBg: "120c0c",
    grade: `eq=contrast=1.14:saturation=1.15:gamma=0.97,${SHARPEN},vignette=PI/6`,
    musicHint: "high-energy, fast tempo, heavy beat and driving bass",
    keywords: ["fitness", "gym", "workout", "sport", "training", "run", "yoga studio", "athlete", "protein"],
  },
  wellness: {
    id: "wellness", label: "Wellness and calm", accent: "7FD6B5", endCardBg: "0c1512",
    grade: `eq=contrast=1.03:saturation=1.05:gamma=1.0,${SHARPEN},vignette=PI/8`,
    musicHint: "calm, airy, soft piano and gentle pads, slow tempo",
    keywords: ["wellness", "spa", "meditation", "skincare", "calm", "relax", "salon", "health", "yoga"],
  },
  kids: {
    id: "kids", label: "Kids and playful", accent: "FF5CA8", endCardBg: "1a1030",
    grade: `eq=contrast=1.05:saturation=1.3:gamma=0.99,${SHARPEN}`,
    musicHint: "bright, playful, bouncy with ukulele, xylophone and claps",
    keywords: ["kids", "children", "cartoon", "nursery", "toy", "playful", "school", "baby"],
  },
  default: {
    id: "default", label: "Story brand", accent: "00C8FF", endCardBg: "10131a",
    grade: `eq=contrast=1.06:saturation=1.12:gamma=0.98,${SHARPEN},vignette=PI/6`,
    musicHint: "warm, upbeat, modern and polished",
    keywords: [],
  },
};

/** Picks a pack from the style name first, then from words in the idea. Falls back to the default. */
export function pickStylePack(style: string, idea: string): StylePack {
  const key = (style ?? "").trim().toLowerCase();
  if (STYLE_PACKS[key] && key !== "default") return STYLE_PACKS[key];
  const hay = ` ${key} ${(idea ?? "").toLowerCase()} `;
  let best: StylePack | null = null;
  let bestScore = 0;
  for (const pack of Object.values(STYLE_PACKS)) {
    const score = pack.keywords.reduce((n, k) => n + (new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(hay) ? 1 : 0), 0);
    if (score > bestScore) { best = pack; bestScore = score; }
  }
  return best ?? STYLE_PACKS.default;
}

export const isHex6 = (s: unknown): s is string => typeof s === "string" && /^[0-9a-fA-F]{6}$/.test(s);

const lin = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};
const relLuminance = (hex: string): number => {
  const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two RRGGBB colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * A user's brand colour replaces the accent only if it is readable against the pack's dark
 * background. Headlines are large and bold, so the large-text threshold (3:1) applies.
 */
export function accentFor(pack: StylePack, brandHex?: string): string {
  if (!isHex6(brandHex)) return pack.accent;
  return contrastRatio(brandHex, pack.endCardBg) >= 3 ? brandHex.toUpperCase() : pack.accent;
}
