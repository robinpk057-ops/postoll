// Music Director: picks a background-music style that fits each video and avoids repeating recent ones.
// Pure code, no network. The prompt it builds is sent to the music model (Lyria) by the worker.

export type Mood = "calm" | "upbeat" | "premium" | "energetic" | "warm" | "serious";

export interface MusicStyle {
  id: string;
  mood: Mood;
  /** languages it suits best; empty means any */
  languages: string[];
  bpm: number;
  prompt: string;
}

export const MUSIC_STYLES: MusicStyle[] = [
  { id: "lofi-chill", mood: "calm", languages: [], bpm: 90, prompt: "Modern lo-fi chill-hop: dusty boom-bap drums, warm sub bass, soft keys, light vinyl texture." },
  { id: "bollywood-pop", mood: "upbeat", languages: ["hi", "ml", "ta"], bpm: 108, prompt: "Modern upbeat Bollywood-pop instrumental: punchy dholak and claps, bright synth plucks, bouncy bass, feel-good like a trending reel." },
  { id: "indian-house", mood: "energetic", languages: ["hi", "ml", "ta"], bpm: 122, prompt: "Modern deep-house with Indian flavour: four-on-the-floor kick, shaker groove, plucky sitar-style synth riff, warm bass." },
  { id: "cinematic-premium", mood: "premium", languages: [], bpm: 100, prompt: "Cinematic commercial beat: soft opening pulse that builds into a full warm beat with strings and deep bass, premium and confident." },
  { id: "street-trap", mood: "energetic", languages: ["hi", "ml", "ta"], bpm: 140, prompt: "Modern half-time street-trap: deep 808 bass, crisp rolling hi-hats, a catchy flute lead, finger snaps, cool and confident." },
  { id: "afro-pop", mood: "upbeat", languages: [], bpm: 105, prompt: "Sunny Afrobeats-pop instrumental: bouncy log-drum percussion, clean guitar plucks, groovy bass, summer reel energy." },
  { id: "phonk-drive", mood: "energetic", languages: [], bpm: 130, prompt: "Trending drift-phonk: gritty cowbell melody, heavy bass, tight snares, aggressive but clean, high energy." },
  { id: "acoustic-warm", mood: "warm", languages: [], bpm: 96, prompt: "Warm acoustic feel-good: fingerpicked guitar, soft claps, light percussion, friendly and honest." },
  { id: "corporate-clean", mood: "serious", languages: [], bpm: 100, prompt: "Clean modern corporate: light pulsing synth, soft piano, steady drums, trustworthy and professional, not boring." },
  { id: "arabic-pop", mood: "upbeat", languages: ["ar"], bpm: 104, prompt: "Modern Arabic-pop instrumental: darbuka and riq groove, oud and synth hook, punchy bass, polished and festive." },
  { id: "arabic-cinematic", mood: "premium", languages: ["ar"], bpm: 96, prompt: "Cinematic Gulf-premium beat: deep strings, oud accents, soft darbuka, confident and luxurious." },
  { id: "tropical-house", mood: "upbeat", languages: [], bpm: 118, prompt: "Bright tropical-house: plucked marimba lead, light percussion, smooth bass, fresh and optimistic." },
];

const RULES =
  "Instrumental only: no vocals, no spoken words. Start with the beat immediately (no slow intro). A clear, steady rhythm that a video editor can cut to on the beat. Polished, radio-quality production. End on a clean final hit.";

/**
 * Chooses a style. Matches mood first, prefers styles that suit the language, and skips the
 * styles used in the last few videos so people do not hear the same sound every time.
 * `seed` makes the pick repeatable (use the video id).
 */
export function pickMusicStyle(opts: { mood: Mood; language: string; recent?: string[]; seed?: number }): MusicStyle {
  const recent = new Set((opts.recent ?? []).slice(-4));
  const fits = (s: MusicStyle) => s.languages.length === 0 || s.languages.includes(opts.language);
  const tiers = [
    MUSIC_STYLES.filter((s) => s.mood === opts.mood && fits(s) && !recent.has(s.id)),
    MUSIC_STYLES.filter((s) => s.mood === opts.mood && !recent.has(s.id)),
    MUSIC_STYLES.filter((s) => fits(s) && !recent.has(s.id)),
    MUSIC_STYLES,
  ];
  const pool = tiers.find((t) => t.length > 0)!;
  // language-specific styles first so Arabic videos get Arabic sound when the mood allows
  const special = pool.filter((s) => s.languages.includes(opts.language));
  const from = special.length ? special : pool;
  return from[Math.abs(Math.floor(opts.seed ?? 0)) % from.length];
}

export function buildMusicPrompt(style: MusicStyle, seconds: number): string {
  const len = Math.max(15, Math.min(30, Math.round(seconds)));
  return `${style.prompt} About ${style.bpm} BPM. Exactly ${len} seconds. ${RULES}`;
}
