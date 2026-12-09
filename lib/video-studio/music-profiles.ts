/**
 * Music styles by kind of content. Each has a known tempo so the edit can be cut to the beat.
 * Every video builds its own prompt from a style plus a seeded variation of lead instrument,
 * mood and bass, so a user making a video every day does not hear the same track twice.
 */
import { seededRandom } from "./edit-recipes";

export interface MusicProfile {
  id: string;
  bpm: number;
  base: string;
  leads: string[];
  moods: string[];
  basses: string[];
}

export const MUSIC_PROFILES: Record<string, MusicProfile> = {
  "indian-house": {
    id: "indian-house", bpm: 122,
    base: "Modern deep-house with Indian flavour: steady four-on-the-floor kick, shaker groove, warm bass, groovy and smooth",
    leads: ["a plucky sitar-style synth riff", "a catchy bansuri flute hook", "tabla and dholak fills over a warm synth pad", "a shimmering santoor-style arpeggio"],
    moods: ["warm and smooth", "bright and energetic", "late-night groovy", "sunny and uplifting"],
    basses: ["a rolling sub bass", "a funky bassline", "a deep warm bass"],
  },
  "bollywood-pop": {
    id: "bollywood-pop", bpm: 108,
    base: "Modern upbeat Bollywood-pop instrumental: punchy dholak and claps, bouncy bass, feel-good like a trending reel",
    leads: ["bright synth plucks", "a playful flute line", "a sparkling guitar riff"],
    moods: ["uplifting", "joyful and bouncy", "confident and fun"],
    basses: ["a bouncy bass", "a round funky bass"],
  },
  "lofi-tabla": {
    id: "lofi-tabla", bpm: 90,
    base: "Modern lo-fi chill-hop: dusty boom-bap drums, soft tabla fills, warm sub bass, light vinyl texture",
    leads: ["a mellow bansuri flute hook", "soft Rhodes chords", "a gentle guitar loop"],
    moods: ["calm and warm", "dreamy", "cosy morning"],
    basses: ["a warm sub bass", "a soft round bass"],
  },
  "chenda-electronic": {
    id: "chenda-electronic", bpm: 128,
    base: "High-energy fusion: Kerala chenda drum rhythms with electronic bass, a riser into a drop every 8 beats, festival energy",
    leads: ["a sharp synth lead", "a nadaswaram-style synth riff", "chanting-free vocal chops with no words"],
    moods: ["exciting", "explosive", "driving and bold"],
    basses: ["a heavy sub bass", "a distorted bass"],
  },
  "street-trap": {
    id: "street-trap", bpm: 140,
    base: "Modern Indian street-trap, half-time feel: deep 808 bass, crisp rolling hi-hats, finger snaps, confident and cool",
    leads: ["a catchy bansuri flute lead", "a dark synth pluck", "a bell melody"],
    moods: ["confident", "intense", "cool and sharp"],
    basses: ["a deep 808 bass", "a booming 808 bass"],
  },
  "cinematic-ritual": {
    id: "cinematic-ritual", bpm: 100,
    base: "Cinematic beat for a premium commercial: a soft opening pulse that builds into a full warm beat, deep bass, tabla",
    leads: ["warm strings", "a soft piano motif", "a cello line"],
    moods: ["premium and elegant", "slow-burning", "refined"],
    basses: ["a deep warm bass", "a smooth sub bass"],
  },
};

const PACK_STYLES: Record<string, string[]> = {
  food: ["indian-house"],
  kids: ["bollywood-pop"],
  fitness: ["chenda-electronic", "street-trap"],
  tech: ["indian-house", "chenda-electronic"],
  luxury: ["cinematic-ritual"],
  wellness: ["lofi-tabla"],
  default: ["indian-house", "bollywood-pop"],
};

const RULES = "Instrumental only: no vocals, no spoken words. Start with the beat immediately (no slow intro). A clear steady rhythm a video editor can cut to on the beat, with a strong kick or snare on every beat. Modern, polished, radio-quality production, not a folk or old-style melody. Keep the tempo constant.";

export function pickMusic(stylePack: string | undefined, seed: string, mood?: string): { profile: MusicProfile; prompt: string; bpm: number } {
  const rnd = seededRandom(`music:${seed}`);
  const ids = PACK_STYLES[stylePack ?? ""] ?? PACK_STYLES.default;
  const profile = MUSIC_PROFILES[ids[Math.floor(rnd() * ids.length)]];
  const pick = (a: string[]): string => a[Math.floor(rnd() * a.length)];
  const prompt = `${profile.base}. Exactly ${profile.bpm} BPM. Lead: ${pick(profile.leads)}. Mood: ${pick(profile.moods)}. Bass: ${pick(profile.basses)}.${mood ? ` Scene mood: ${mood}.` : ""} ${RULES}`;
  return { profile, prompt, bpm: profile.bpm };
}
