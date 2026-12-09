/**
 * Builds a first edit plan from a job's finished shots plus the optional
 * extras stored on the job (captions, voice, music, grade). The planner that
 * fills job.plan comes later; this only reads what is there.
 */
import type { EditCaption, EditClip, EditPlan, EditTransition, EndCard, Headline, VoiceSegment } from "./edit-plan";
import { pickRecipe, seededRandom, type EditRecipe } from "./edit-recipes";

export interface PlanShot {
  idx: number;
  seconds: number;
  output_url: string | null;
  shot_type?: string;
}

export interface JobPlanExtras {
  captions?: EditCaption[];
  voice?: { url: string; segments: VoiceSegment[]; gain?: number };
  music?: { url: string; gain?: number };
  grade?: string | null;
  endCard?: EndCard;
  theme?: { accent: string };
  /** Request for a generated instrumental track; filled into `music` by the worker. */
  musicPrompt?: string;
  musicTried?: boolean;
  /** The written script; each shot may carry short on-screen headline text. */
  script?: { shots?: Array<{ overlayText?: string }> };
  /** Style pack id; picks the edit recipe (cut rhythm, transitions). */
  stylePack?: string;
  /** Real photos from the brand kit used as quick cutaways between cuts. */
  cutaways?: string[];
  /** Makes the shuffle repeatable: the same job always gets the same edit. */
  seed?: string;
}

/** "Spice Garden" -> two-colour parts: all words white, the last word in the accent colour. */
export function headlineParts(text: string): Headline["parts"] {
  const words = text.split(/\s+/).filter(Boolean);
  return words.map((w, i) => ({ text: w, accent: words.length > 1 && i === words.length - 1 }));
}

const MIN_CUT = 0.45;
const MAX_STILL_SEC = 2.4;

/**
 * Turns each finished shot into several quick cuts (different framings of the same shot), and
 * slips real-photo cutaways between them. Returns the clips, the transition for each join and
 * where each original shot starts on the final timeline (for headlines).
 */
export function buildMontage(ordered: PlanShot[], recipe: EditRecipe, cutaways: string[], seed: string): { clips: EditClip[]; transitions: EditTransition[]; starts: number[] } {
  const rnd = seededRandom(seed);
  const between = (r: [number, number]): number => r[0] + (r[1] - r[0]) * rnd();
  const focusPool = [{ x: 0.5, y: 0.5 }, { x: 0.15, y: 0.25 }, { x: 0.85, y: 0.3 }, { x: 0.2, y: 0.8 }, { x: 0.8, y: 0.75 }, { x: 0.5, y: 0.15 }];
  const items: Array<{ clip: EditClip; seg: number; first: boolean; sameSourceAsPrev: boolean }> = [];
  let cutCount = 0;
  let cutawayIdx = Math.floor(rnd() * Math.max(1, cutaways.length));

  ordered.forEach((s, segIdx) => {
    const still = s.shot_type === "image_motion";
    // A photo is never held long: a still on screen for many seconds is what makes a video feel static.
    const seconds = still ? Math.min(s.seconds, MAX_STILL_SEC) : s.seconds;
    const n = Math.max(1, Math.floor(seconds / Math.max(MIN_CUT, between(recipe.cutSec))));
    const len = seconds / n;
    for (let k = 0; k < n; k++) {
      // Alternate a wide framing and a punch-in, moving the focus each time.
      const punchIn = k % 2 === 1 || (still && n > 1);
      const f0 = punchIn ? between(recipe.punch) : 1.0;
      const f1 = punchIn ? f0 + 0.06 : 1.0 + (recipe.punch[0] - 1) * 0.5;
      const clip: EditClip = {
        path: s.output_url as string,
        inSec: still ? 0 : Number((k * len).toFixed(3)),
        outSec: still ? Number(len.toFixed(3)) : Number(((k + 1) * len).toFixed(3)),
        hasAudio: false,
        still,
        zoom: k % 2 === 0 ? { from: f0, to: f1 } : { from: f1, to: f0 },
        focus: focusPool[Math.floor(rnd() * focusPool.length)],
      };
      items.push({ clip, seg: segIdx, first: k === 0, sameSourceAsPrev: k > 0 });
      cutCount++;
      const last = segIdx === ordered.length - 1 && k === n - 1;
      if (!last && cutaways.length && recipe.cutawayEvery > 0 && cutCount % recipe.cutawayEvery === 0) {
        const dur = Number(between(recipe.cutawaySec).toFixed(2));
        const url = cutaways[cutawayIdx++ % cutaways.length];
        items.push({
          clip: { path: url, inSec: 0, outSec: dur, hasAudio: false, still: true, zoom: { from: 1.0, to: 1.0 + (recipe.punch[0] - 1) * 0.8 }, focus: focusPool[Math.floor(rnd() * focusPool.length)] },
          seg: -1, first: false, sameSourceAsPrev: false,
        });
      }
    }
  });

  const transitions: EditTransition[] = [];
  const starts: number[] = ordered.map(() => 0);
  let t = 0;
  items.forEach((it, i) => {
    if (it.seg >= 0 && it.first) starts[it.seg] = Number(t.toFixed(2));
    const dur = it.clip.outSec - it.clip.inSec;
    if (i < items.length - 1) {
      const next = items[i + 1];
      const shorter = Math.min(dur, next.clip.outSec - next.clip.inSec);
      // A cut inside the same shot is almost a hard jump cut; a change of scene gets a styled transition.
      const want = next.sameSourceAsPrev ? 0.05 : between(recipe.transitionSec);
      const secs = Number(Math.max(0.04, Math.min(want, shorter * 0.35)).toFixed(3));
      const kind = next.sameSourceAsPrev ? "fade" : recipe.transitions[Math.floor(rnd() * recipe.transitions.length)];
      transitions.push({ kind, seconds: secs });
      t += dur - secs;
    }
  });
  return { clips: items.map((i) => i.clip), transitions, starts };
}

export function buildBasicEditPlan(shots: PlanShot[], extras: JobPlanExtras = {}): EditPlan | null {
  const ordered = [...shots].sort((a, b) => a.idx - b.idx);
  if (!ordered.length || ordered.some((s) => !s.output_url)) return null;
  const recipe = pickRecipe(extras.stylePack);
  const montage = buildMontage(ordered, recipe, extras.cutaways ?? [], extras.seed ?? "default");
  const plan: EditPlan = {
    width: 1080,
    height: 1920,
    fps: 30,
    clips: montage.clips,
    transitions: montage.transitions,
    captions: extras.captions ?? [],
  };
  // Headlines come from the script's per-shot overlay text, timed where each shot starts on the final timeline.
  const headlines: Headline[] = [];
  ordered.forEach((s, i) => {
    const text = extras.script?.shots?.[s.idx]?.overlayText?.trim();
    if (text) headlines.push({ atSec: Number((montage.starts[i] + 0.25).toFixed(2)), durSec: Math.max(0.8, s.seconds - 0.7), parts: headlineParts(text) });
  });
  if (headlines.length) plan.headlines = headlines;
  if (extras.grade !== undefined) plan.grade = extras.grade;
  if (extras.theme) plan.theme = extras.theme;
  if (extras.endCard?.lines?.length) plan.endCard = { lines: extras.endCard.lines, seconds: extras.endCard.seconds > 0 ? extras.endCard.seconds : 2.5, accent: extras.endCard.accent, bg: extras.endCard.bg };
  if (extras.voice?.url && extras.voice.segments?.length) {
    plan.voice = { path: extras.voice.url, segments: extras.voice.segments, gain: extras.voice.gain };
  }
  if (extras.music?.url) plan.music = { path: extras.music.url, gain: extras.music.gain };
  return plan;
}
