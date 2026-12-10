/**
 * Music styles by kind of content. Each has a known tempo so the edit can be cut to the beat.
 * Every video builds its own prompt from a style plus a seeded variation of lead instrument,
 * mood and bass, so a user making a video every day does not hear the same track twice.
 */
import { seededRandom } from "./edit-recipes";
import { KIND_MUSIC } from "./style-library";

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
  "cafe-groove": {
    id: "cafe-groove", bpm: 112,
    base: "Modern feel-good cafe house in the style of trending lifestyle reels: soft four-on-the-floor kick, finger snaps, warm plucky bass, light shaker, polished and sunny",
    leads: ["a bright marimba and pluck melody", "a warm electric piano riff", "a jangly acoustic guitar hook", "a glassy synth pluck arpeggio"],
    moods: ["sunny and feel-good", "smooth and stylish", "cosy but upbeat"],
    basses: ["a warm round bass", "a bouncy funk bass"],
  },
  "tropical-house": {
    id: "tropical-house", bpm: 116,
    base: "Tropical house for a summer lifestyle reel: crisp claps, steel-drum style plucks, airy synth chords, bouncy bassline, fresh and modern",
    leads: ["a steel-drum style pluck melody", "a breezy marimba hook", "a sparkling synth lead"],
    moods: ["fresh and breezy", "bright and happy", "easy and stylish"],
    basses: ["a bouncy sub bass", "a rounded warm bass"],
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

Object.assign(MUSIC_PROFILES, {
  "acoustic-sunshine": { id: "acoustic-sunshine", bpm: 104,
    base: "Sunny acoustic-pop for a feel-good lifestyle reel: strummed acoustic guitar, hand claps, light kick and shaker, warm and friendly",
    leads: ["a bright strummed guitar hook", "a whistled melody over ukulele", "a warm marimba line"],
    moods: ["happy and homely", "sunny morning", "light and cheerful"], basses: ["a round upright-style bass", "a soft warm bass"] },
  "lounge-deep": { id: "lounge-deep", bpm: 118,
    base: "Stylish deep-house lounge for fashion and beauty: smooth four-on-the-floor, silky bass, airy chords, tasteful hi-hats, modern and expensive-sounding",
    leads: ["a silky electric piano chord line", "a soft vocal-free synth pad hook", "a smooth plucked guitar loop"],
    moods: ["sleek and confident", "sensual and smooth", "polished evening"], basses: ["a deep rolling bass", "a smooth sub bass"] },
  "synth-night": { id: "synth-night", bpm: 124,
    base: "Night-drive synth pop: pulsing analogue bass, gated snare, shimmering arpeggios, neon late-night energy with a driving four-on-the-floor kick",
    leads: ["a glittering synth arpeggio", "a bold saw-synth lead", "a retro electric-guitar hook"],
    moods: ["neon and electric", "cool and driving", "dark and glossy"], basses: ["a pulsing analogue bass", "a deep sub bass"] },
  "uplift-corporate": { id: "uplift-corporate", bpm: 110,
    base: "Modern uplifting brand-film pop-electronic: clean kick and claps, plucky synths, bright piano, confident forward motion, trustworthy and fresh",
    leads: ["a bright piano riff", "a plucky synth motif", "a clean electric-guitar chord hook"],
    moods: ["optimistic and clear", "confident and friendly", "fresh and forward"], basses: ["a clean round bass", "a punchy synth bass"] },
  "ambient-pulse": { id: "ambient-pulse", bpm: 96,
    base: "Calm ambient with a soft steady pulse: gentle kick and brushed percussion, warm pads, soft piano, spacious and soothing but with a clear rhythm",
    leads: ["a soft piano motif", "a glassy bell pad", "a gentle harp-like pluck"],
    moods: ["serene and warm", "slow and reassuring", "gentle morning"], basses: ["a soft sub bass", "a warm low pad bass"] },
});

const PACK_STYLES: Record<string, string[]> = {
  food: ["indian-house", "cafe-groove", "tropical-house"],
  kids: ["bollywood-pop"],
  fitness: ["chenda-electronic", "street-trap"],
  tech: ["indian-house", "chenda-electronic"],
  luxury: ["cinematic-ritual"],
  wellness: ["lofi-tabla"],
  default: ["cafe-groove", "indian-house", "tropical-house", "bollywood-pop"],
};

const RULES = "Instrumental only: no vocals, no spoken words. Start with the beat immediately (no slow intro). A clear steady rhythm a video editor can cut to on the beat, with a strong kick or snare on every beat. Modern, polished, radio-quality production, not a folk or old-style melody. Keep the tempo constant.";

export function pickMusic(stylePack: string | undefined, seed: string, mood?: string, kind?: string, forcedProfile?: string): { profile: MusicProfile; prompt: string; bpm: number } {
  const rnd = seededRandom(`music:${seed}`);
  const kindIds = ((kind ? KIND_MUSIC[kind as keyof typeof KIND_MUSIC] : undefined) ?? []).filter((id) => MUSIC_PROFILES[id]);
  const ids = kindIds.length ? kindIds : PACK_STYLES[stylePack ?? ""] ?? PACK_STYLES.default;
  const seeded = MUSIC_PROFILES[ids[Math.floor(rnd() * ids.length)]];
  const profile = (forcedProfile && MUSIC_PROFILES[forcedProfile]) || seeded;
  const pick = (a: string[]): string => a[Math.floor(rnd() * a.length)];
  const prompt = `${profile.base}. Exactly ${profile.bpm} BPM. Lead: ${pick(profile.leads)}. Mood: ${pick(profile.moods)}. Bass: ${pick(profile.basses)}.${mood ? ` Scene mood: ${mood}.` : ""} ${RULES}`;
  return { profile, prompt, bpm: profile.bpm };
}
