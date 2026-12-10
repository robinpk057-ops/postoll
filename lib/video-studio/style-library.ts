/**
 * Style library: the creative choices a professional editor makes for each kind of business,
 * so a spa never gets a neon nightclub edit and a gym never gets a soft pastel one.
 *
 * Every choice (colour look, type look, edit rhythm, music) lists the content kinds it suits.
 * The picker only offers choices that fit the kind, then rotates them by seed so a business
 * posting every day does not see the same combination twice in a row. Pure code: no I/O.
 * Add new looks, fonts and rhythms here; nothing else needs to change.
 */

export type ContentKind =
  | "cafe" | "restaurant" | "bakery" | "nightlife" | "fashion" | "jewellery" | "beauty" | "wellness"
  | "fitness" | "property" | "tech" | "education" | "clinic" | "auto" | "home_services" | "kids" | "general";

export const ALL_KINDS: ContentKind[] = [
  "cafe", "restaurant", "bakery", "nightlife", "fashion", "jewellery", "beauty", "wellness",
  "fitness", "property", "tech", "education", "clinic", "auto", "home_services", "kids", "general",
];

const KIND_WORDS: Record<Exclude<ContentKind, "general">, string[]> = {
  cafe: ["cafe", "coffee", "espresso", "latte", "barista", "tea house", "chai", "starbucks", "brew"],
  restaurant: ["restaurant", "biryani", "dish", "menu", "chef", "kitchen", "pizza", "burger", "meal", "dining", "food", "thali", "dosa", "grill", "street food"],
  bakery: ["bakery", "cake", "dessert", "pastry", "cookie", "bread", "donut", "sweet", "chocolate", "ice cream", "icecream"],
  nightlife: ["bar", "pub", "club", "lounge", "cocktail", "nightlife", "dj", "party", "brewery", "mocktail"],
  fashion: ["fashion", "boutique", "clothing", "apparel", "saree", "outfit", "garment", "sneaker", "shoe", "streetwear", "couture"],
  jewellery: ["jewellery", "jewelry", "gold", "diamond", "ring", "necklace", "watch", "perfume", "luxury"],
  beauty: ["salon", "makeup", "skincare", "hair", "nails", "beauty", "barber", "bridal", "facial", "cosmetic"],
  wellness: ["spa", "wellness", "meditation", "yoga", "massage", "ayurveda", "calm", "relax", "retreat"],
  fitness: ["gym", "fitness", "workout", "crossfit", "training", "athlete", "protein", "sport", "boxing"],
  property: ["real estate", "property", "apartment", "villa", "hotel", "resort", "homestay", "interior", "travel", "tour", "holiday", "flat"],
  tech: ["software", "app", "startup", "saas", "gadget", "tech", "platform", "fintech", "agency", "marketing"],
  education: ["school", "coaching", "course", "tutor", "academy", "class", "learn", "training institute", "university", "exam"],
  clinic: ["clinic", "dental", "dentist", "doctor", "hospital", "physio", "therapy", "pharmacy", "health", "diagnostic"],
  auto: ["car", "bike", "garage", "auto", "detailing", "showroom", "tyre", "motor", "ev", "workshop"],
  home_services: ["cleaning", "plumber", "plumbing", "electrician", "repair", "renovation", "painting", "pest", "laundry", "furniture"],
  kids: ["kids", "children", "toy", "nursery", "preschool", "baby", "cartoon", "playful"],
};

const PACK_TO_KIND: Record<string, ContentKind> = {
  food: "restaurant", tech: "tech", luxury: "jewellery", fitness: "fitness", wellness: "wellness", kids: "kids",
};

/** Words that make a video an offer or launch video whatever the business is. */
export const OFFER_RE = /\b(sale|offer|discount|\d+ ?% ?off|deal|combo|grand opening|launch|festival|limited time)\b/i;

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Works out what kind of business a video is for, from the style name and the idea. */
export function detectKind(style: string, idea: string, packId?: string): ContentKind {
  const key = (style ?? "").trim().toLowerCase();
  if ((ALL_KINDS as string[]).includes(key) && key !== "general") return key as ContentKind;
  const hay = ` ${key} ${(idea ?? "").toLowerCase()} `;
  let best: ContentKind | null = null;
  let bestScore = 0;
  for (const kind of Object.keys(KIND_WORDS) as Array<keyof typeof KIND_WORDS>) {
    const score = KIND_WORDS[kind].reduce((n, w) => n + (new RegExp(`\\b${esc(w)}\\b`).test(hay) ? 1 : 0), 0);
    if (score > bestScore) { best = kind; bestScore = score; }
  }
  if (best) return best;
  return (packId && PACK_TO_KIND[packId]) || "general";
}

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

type Fit = ContentKind[] | "*";

/** The feeling of a video. Fonts, looks and edit rhythms are matched to it so a calm quote never gets a playful font. */
export type Tone = "calm" | "neutral" | "energetic" | "playful";
const fits = (f: Fit, k: ContentKind): boolean => f === "*" || f.includes(k);

/** Seeded rotation over the choices that fit the kind; recently used ids are skipped when possible. */
export function rotate<T extends { id: string; kinds: Fit; tones?: Tone[] }>(list: T[], kind: ContentKind, seed: string, recent: string[] = [], tone?: Tone): T {
  const byKind = list.filter((x) => fits(x.kinds, kind));
  const byTone = tone ? byKind.filter((x) => !x.tones || x.tones.includes(tone)) : byKind;
  const ok = byTone.length ? byTone : byKind;
  const pool0 = ok.length ? ok : list.filter((x) => x.kinds === "*");
  const fresh = pool0.filter((x) => !recent.includes(x.id));
  const pool = fresh.length ? fresh : pool0;
  return pool[hash(seed) % pool.length];
}

// ---------------------------------------------------------------------------------------------
// Colour looks (ffmpeg grade chains). Each is checked to run on ffmpeg 4.4+.
// ---------------------------------------------------------------------------------------------
const SHARP = "unsharp=5:5:0.5:5:5:0.0";

export interface Look { id: string; label: string; grade: string; kinds: Fit; tones?: Tone[] }

export const LOOKS: Look[] = [
  { id: "warm-gold", label: "Warm gold", kinds: ["cafe", "restaurant", "bakery"],
    grade: `eq=contrast=1.08:saturation=1.22:gamma=0.97,colorbalance=rs=0.05:bs=-0.05,${SHARP},vignette=PI/6` },
  { id: "golden-hour", label: "Golden hour", kinds: ["cafe", "restaurant", "property", "fashion", "wellness", "beauty", "general"],
    grade: `eq=contrast=1.06:saturation=1.18:gamma=0.97,colorbalance=rs=0.08:rm=0.07:rh=0.06:bs=-0.08:bm=-0.07:bh=-0.06,vignette=PI/6` },
  { id: "teal-orange", label: "Cinematic teal and orange", kinds: ["restaurant", "fashion", "property", "auto", "fitness", "tech", "nightlife", "general"],
    grade: `eq=contrast=1.1:saturation=1.1,colorbalance=rs=-0.05:bs=0.08:rh=0.07:bh=-0.07,${SHARP},vignette=PI/6` },
  { id: "film-grain", label: "Warm film grain", kinds: ["cafe", "bakery", "fashion", "property", "beauty", "general"],
    grade: `eq=contrast=1.06:saturation=1.05,colorbalance=rm=0.04:bm=-0.04,noise=alls=7:allf=t,vignette=PI/5` },
  { id: "pastel-airy", label: "Pastel and airy", kinds: ["bakery", "beauty", "wellness", "kids", "fashion", "cafe"],
    grade: `eq=brightness=0.04:contrast=0.94:saturation=0.92:gamma=1.06,colorbalance=rh=0.02:bh=0.03` },
  { id: "high-key", label: "Bright and clean", kinds: ["tech", "education", "clinic", "home_services", "beauty", "bakery", "kids", "general"],
    grade: `eq=brightness=0.05:contrast=1.05:saturation=1.05:gamma=1.05,${SHARP}` },
  { id: "vivid-pop", label: "Vivid pop", kinds: ["kids", "restaurant", "bakery", "fitness", "nightlife"],
    grade: `eq=contrast=1.12:saturation=1.4:gamma=0.98,${SHARP}` },
  { id: "matte-fade", label: "Matte faded", kinds: ["fashion", "cafe", "beauty", "jewellery", "property"],
    grade: `eq=contrast=0.95:saturation=0.92,colorlevels=romin=0.07:gomin=0.07:bomin=0.07:romax=0.95:gomax=0.95:bomax=0.95` },
  { id: "moody-dark", label: "Moody and dark", kinds: ["jewellery", "nightlife", "restaurant", "auto", "fashion"],
    grade: `eq=contrast=1.18:brightness=-0.04:saturation=0.95:gamma=0.92,vignette=PI/4` },
  { id: "noir", label: "Noir contrast", kinds: ["jewellery", "fashion", "auto", "fitness", "nightlife"],
    grade: `eq=contrast=1.25:saturation=0.75:gamma=0.95,${SHARP},vignette=PI/4` },
  { id: "neon-night", label: "Neon night", kinds: ["nightlife", "tech", "auto"],
    grade: `eq=contrast=1.15:saturation=1.35:gamma=0.9,colorbalance=rs=0.05:bs=0.1:bm=0.05,vignette=PI/4` },
  { id: "cool-steel", label: "Cool steel", kinds: ["tech", "auto", "clinic", "fitness", "home_services"],
    grade: `eq=contrast=1.1:saturation=0.9,colorbalance=rs=-0.05:bs=0.06:bm=0.04,${SHARP}` },
  { id: "soft-glow", label: "Soft glow", kinds: ["beauty", "wellness", "jewellery", "kids", "bakery"],
    grade: `eq=contrast=0.97:saturation=1.05:brightness=0.02,unsharp=5:5:-0.4:5:5:0.0,vignette=PI/8` },
  { id: "retro-warm", label: "Retro warm", kinds: ["cafe", "restaurant", "bakery", "fashion", "nightlife"],
    grade: `eq=contrast=1.04:saturation=0.9,colorbalance=rs=0.05:rm=0.06:bs=-0.07:bm=-0.05,noise=alls=9:allf=t,vignette=PI/4` },
  { id: "fresh-green", label: "Fresh and natural", kinds: ["wellness", "clinic", "restaurant", "home_services", "property"],
    grade: `eq=saturation=1.2:contrast=1.05,colorbalance=gm=0.05:rm=-0.02,${SHARP}` },
  { id: "luxe-contrast", label: "Luxe contrast", kinds: ["jewellery", "fashion", "property", "beauty"],
    grade: `eq=contrast=1.12:saturation=0.95:gamma=0.96,${SHARP},vignette=PI/5` },
];

// ---------------------------------------------------------------------------------------------
// Type looks (fonts and text treatment). All fonts are free Google Fonts under the Open Font
// Licence; scripts/fetch-fonts.mjs downloads them into assets/fonts.
// ---------------------------------------------------------------------------------------------
export interface TypeLook {
  id: string;
  label: string;
  /** Family name as the font itself declares it (what the subtitle renderer looks up). */
  fontName: string;
  /** File saved in assets/fonts. */
  file: string;
  /** Source of the file (Google Fonts repository, raw). */
  url: string;
  bold: boolean;
  upper: boolean;
  /** Big punchy headline size, quote size, spoken-caption size. */
  headSize: number;
  quoteSize: number;
  capSize: number;
  /** Letter spacing in pixels for the quote line. */
  spacing: number;
  outline: number;
  kinds: Fit;
  tones?: Tone[];
}

const GF = "https://raw.githubusercontent.com/google/fonts/main/ofl";

export const TYPE_LOOKS: TypeLook[] = [
  { id: "poppins", label: "Poppins Bold, clean modern", fontName: "Poppins", file: "Poppins-Bold.ttf", url: `${GF}/poppins/Poppins-Bold.ttf`, bold: true, upper: false, headSize: 150, quoteSize: 96, capSize: 104, spacing: 3, outline: 6, kinds: "*" },
  { id: "poppins-extra", label: "Poppins ExtraBold, strong modern", fontName: "Poppins ExtraBold", file: "Poppins-ExtraBold.ttf", url: `${GF}/poppins/Poppins-ExtraBold.ttf`, bold: false, upper: false, headSize: 150, quoteSize: 98, capSize: 104, spacing: 2, outline: 7, kinds: ["tech", "education", "fitness", "restaurant", "cafe", "kids", "home_services", "clinic", "general"] },
  { id: "bebas", label: "Bebas Neue, tall poster caps", fontName: "Bebas Neue", file: "BebasNeue-Regular.ttf", url: `${GF}/bebasneue/BebasNeue-Regular.ttf`, bold: false, upper: true, headSize: 200, quoteSize: 110, capSize: 130, spacing: 6, outline: 5, kinds: ["fitness", "nightlife", "auto", "restaurant", "cafe", "fashion", "tech", "general"] },
  { id: "anton", label: "Anton, heavy impact", fontName: "Anton", file: "Anton-Regular.ttf", url: `${GF}/anton/Anton-Regular.ttf`, bold: false, upper: true, headSize: 190, quoteSize: 100, capSize: 120, spacing: 4, outline: 5, kinds: ["fitness", "auto", "nightlife", "restaurant", "home_services", "general"] },
  { id: "dm-serif", label: "DM Serif Display, elegant serif", fontName: "DM Serif Display", file: "DMSerifDisplay-Regular.ttf", url: `${GF}/dmserifdisplay/DMSerifDisplay-Regular.ttf`, bold: false, upper: false, headSize: 160, quoteSize: 92, capSize: 108, spacing: 3, outline: 4, kinds: ["jewellery", "fashion", "property", "beauty", "wellness", "cafe", "bakery", "clinic"] },
  { id: "abril", label: "Abril Fatface, fashion editorial", fontName: "Abril Fatface", file: "AbrilFatface-Regular.ttf", url: `${GF}/abrilfatface/AbrilFatface-Regular.ttf`, bold: false, upper: false, headSize: 160, quoteSize: 90, capSize: 108, spacing: 2, outline: 4, kinds: ["fashion", "beauty", "jewellery", "bakery", "cafe"] },
  { id: "pacifico", label: "Pacifico, friendly script", fontName: "Pacifico", file: "Pacifico-Regular.ttf", url: `${GF}/pacifico/Pacifico-Regular.ttf`, bold: false, upper: false, headSize: 140, quoteSize: 84, capSize: 96, spacing: 1, outline: 5, kinds: ["bakery", "kids", "beauty"] },
  { id: "satisfy", label: "Satisfy, soft handwriting", fontName: "Satisfy", file: "Satisfy-Regular.ttf", url: `${GF}/satisfy/Satisfy-Regular.ttf`, bold: false, upper: false, headSize: 150, quoteSize: 96, capSize: 100, spacing: 1, outline: 4, kinds: ["wellness", "beauty", "bakery", "cafe", "property", "jewellery"] },
  { id: "lobster", label: "Lobster, retro diner", fontName: "Lobster", file: "Lobster-Regular.ttf", url: `${GF}/lobster/Lobster-Regular.ttf`, bold: false, upper: false, headSize: 150, quoteSize: 88, capSize: 100, spacing: 1, outline: 5, kinds: ["bakery", "kids"] },
  { id: "righteous", label: "Righteous, rounded futuristic", fontName: "Righteous", file: "Righteous-Regular.ttf", url: `${GF}/righteous/Righteous-Regular.ttf`, bold: false, upper: false, headSize: 150, quoteSize: 84, capSize: 104, spacing: 3, outline: 5, kinds: ["tech", "nightlife", "education", "kids", "auto"] },
  { id: "archivo-black", label: "Archivo Black, solid business", fontName: "Archivo Black", file: "ArchivoBlack-Regular.ttf", url: `${GF}/archivoblack/ArchivoBlack-Regular.ttf`, bold: false, upper: false, headSize: 130, quoteSize: 74, capSize: 92, spacing: 2, outline: 5, kinds: ["tech", "education", "home_services", "auto", "clinic", "property", "fitness"] },
  { id: "staatliches", label: "Staatliches, event poster", fontName: "Staatliches", file: "Staatliches-Regular.ttf", url: `${GF}/staatliches/Staatliches-Regular.ttf`, bold: false, upper: true, headSize: 190, quoteSize: 104, capSize: 124, spacing: 5, outline: 5, kinds: ["nightlife", "fitness", "auto", "restaurant", "education", "general"] },
  { id: "bungee", label: "Bungee, neon signage", fontName: "Bungee", file: "Bungee-Regular.ttf", url: `${GF}/bungee/Bungee-Regular.ttf`, bold: false, upper: true, headSize: 120, quoteSize: 66, capSize: 84, spacing: 2, outline: 5, kinds: ["nightlife", "auto", "tech", "restaurant"] },
  { id: "bangers", label: "Bangers, comic burst", fontName: "Bangers", file: "Bangers-Regular.ttf", url: `${GF}/bangers/Bangers-Regular.ttf`, bold: false, upper: true, headSize: 180, quoteSize: 100, capSize: 116, spacing: 3, outline: 6, kinds: ["kids", "fitness"] },
  { id: "chewy", label: "Chewy, playful rounded", fontName: "Chewy", file: "Chewy-Regular.ttf", url: `${GF}/chewy/Chewy-Regular.ttf`, bold: false, upper: false, headSize: 160, quoteSize: 92, capSize: 108, spacing: 2, outline: 6, kinds: ["kids", "bakery", "cafe"] },
  { id: "marker", label: "Permanent Marker, hand-written", fontName: "Permanent Marker", file: "PermanentMarker-Regular.ttf", url: `${GF}/permanentmarker/PermanentMarker-Regular.ttf`, bold: false, upper: false, headSize: 140, quoteSize: 84, capSize: 96, spacing: 1, outline: 5, kinds: ["home_services", "education", "kids", "fashion"] },
];

// ---------------------------------------------------------------------------------------------
// Edit rhythms (cut speed, transitions, punch-ins) by kind of content.
// ---------------------------------------------------------------------------------------------
export interface RhythmChoice { id: string; recipe: string; kinds: Fit; tones?: Tone[] }

export const RHYTHMS: RhythmChoice[] = [
  { id: "fast-food", recipe: "fast-food", kinds: ["restaurant", "cafe", "bakery", "kids"] },
  { id: "energetic", recipe: "energetic", kinds: ["fitness", "auto", "nightlife", "tech", "kids"] },
  { id: "snappy-social", recipe: "snappy-social", kinds: ["fashion", "beauty", "cafe", "restaurant", "bakery", "tech", "education", "general", "home_services"] },
  { id: "calm-premium", recipe: "calm-premium", kinds: ["jewellery", "wellness", "fashion", "property", "beauty", "clinic"] },
  { id: "smooth-glide", recipe: "smooth-glide", kinds: ["property", "wellness", "clinic", "jewellery", "auto", "home_services", "cafe"] },
  { id: "story", recipe: "story", kinds: "*" },
  { id: "playful-pop", recipe: "playful-pop", kinds: ["kids", "bakery", "cafe", "education"] },
  { id: "club-cuts", recipe: "club-cuts", kinds: ["nightlife", "fitness", "fashion", "auto"] },
];

const T = (o: Record<string, Tone[]>, list: Array<{ id: string; tones?: Tone[] }>): void => { for (const x of list) if (o[x.id]) x.tones = o[x.id]; };
T({ "golden-hour": ["calm", "neutral"], "teal-orange": ["energetic", "neutral"], "film-grain": ["calm", "neutral"], "pastel-airy": ["calm", "playful"],
  "high-key": ["neutral", "playful"], "vivid-pop": ["energetic", "playful"], "matte-fade": ["calm", "neutral"], "moody-dark": ["calm", "energetic"], noir: ["energetic", "calm"],
  "neon-night": ["energetic"], "cool-steel": ["neutral", "energetic"], "soft-glow": ["calm"], "retro-warm": ["neutral", "playful"], "fresh-green": ["calm", "neutral"], "luxe-contrast": ["calm", "neutral"] }, LOOKS);
T({ "poppins-extra": ["neutral", "energetic"], bebas: ["energetic", "neutral"], anton: ["energetic"], "dm-serif": ["calm", "neutral"], abril: ["calm", "neutral"], pacifico: ["playful", "neutral"],
  satisfy: ["calm"], lobster: ["playful", "neutral"], righteous: ["energetic", "neutral"], "archivo-black": ["neutral", "energetic"], staatliches: ["energetic"], bungee: ["energetic"],
  bangers: ["playful", "energetic"], chewy: ["playful"], marker: ["playful", "neutral"] }, TYPE_LOOKS);
T({ "fast-food": ["energetic", "playful", "neutral"], energetic: ["energetic"], "snappy-social": ["neutral", "playful"], "calm-premium": ["calm"], "smooth-glide": ["calm"],
  story: ["neutral", "calm"], "playful-pop": ["playful"], "club-cuts": ["energetic"] }, RHYTHMS);

// ---------------------------------------------------------------------------------------------
// Music styles by kind. Ids refer to MUSIC_PROFILES in music-profiles.ts.
// ---------------------------------------------------------------------------------------------
export const KIND_MUSIC: Partial<Record<ContentKind, string[]>> = {
  cafe: ["cafe-groove", "acoustic-sunshine", "chill-keys-beat", "afro-groove"],
  restaurant: ["viral-trap-brass", "afro-groove", "cafe-groove", "clean-pop-dance"],
  bakery: ["acoustic-sunshine", "cafe-groove", "clean-pop-dance"],
  nightlife: ["synth-night", "street-trap", "lounge-deep", "phonk-drive"],
  fashion: ["lounge-deep", "cinematic-impact", "clean-pop-dance", "synth-night"],
  jewellery: ["cinematic-impact", "cinematic-ritual", "lounge-deep"],
  beauty: ["lounge-deep", "acoustic-sunshine", "ambient-pulse", "clean-pop-dance"],
  wellness: ["ambient-pulse", "chill-keys-beat"],
  fitness: ["phonk-drive", "street-trap", "synth-night", "clean-pop-dance"],
  property: ["cinematic-impact", "uplift-corporate", "lounge-deep"],
  tech: ["uplift-corporate", "synth-night", "clean-pop-dance"],
  education: ["uplift-corporate", "acoustic-sunshine"],
  clinic: ["ambient-pulse", "uplift-corporate"],
  auto: ["phonk-drive", "street-trap", "cinematic-impact", "synth-night"],
  home_services: ["uplift-corporate", "acoustic-sunshine"],
  kids: ["clean-pop-dance", "acoustic-sunshine"],
};

/** The full set of creative choices for one video. */
export interface StyleKit {
  kind: ContentKind;
  look: Look;
  type: TypeLook;
  rhythm: RhythmChoice;
}

export function pickKit(kind: ContentKind, seed: string, recent: { look?: string[]; type?: string[]; rhythm?: string[] } = {}, tone?: Tone): StyleKit {
  return {
    kind,
    look: rotate(LOOKS, kind, `${seed}:look`, recent.look, tone),
    type: rotate(TYPE_LOOKS, kind, `${seed}:type`, recent.type, tone),
    rhythm: rotate(RHYTHMS, kind, `${seed}:rhythm`, recent.rhythm, tone),
  };
}

/** What the planner stores in the job so the editor can draw the text look. */
export function typeLookForPlan(t: TypeLook): { fontName: string; bold: boolean; upper: boolean; headSize: number; quoteSize: number; capSize: number; spacing: number; outline: number } {
  return { fontName: t.fontName, bold: t.bold, upper: t.upper, headSize: t.headSize, quoteSize: t.quoteSize, capSize: t.capSize, spacing: t.spacing, outline: t.outline };
}
