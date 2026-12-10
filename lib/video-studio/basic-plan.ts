/**
 * Builds a first edit plan from a job's finished shots plus the optional
 * extras stored on the job (captions, voice, music, grade). The planner that
 * fills job.plan comes later; this only reads what is there.
 */
import { clipDur, type PlanTypeLook, type EditCaption, type EditClip, type EditPlan, type EditTransition, type EndCard, type Headline, type VoiceSegment } from "./edit-plan";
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
  /** Text rule of the trend: only "bold" uses the big headline look. */
  textMode?: "none" | "quote" | "bold";
  /** The written script; each shot may carry short on-screen headline text. */
  script?: { shots?: Array<{ overlayText?: string }> };
  /** Style pack id; picks the edit recipe (cut rhythm, transitions). */
  stylePack?: string;
  /** Real photos from the brand kit used as quick cutaways between cuts. */
  cutaways?: string[];
  /** Makes the shuffle repeatable: the same job always gets the same edit. */
  seed?: string;
  /** Text look (font, sizes) chosen from the style library. */
  typeLook?: PlanTypeLook;
  /** Edit rhythm id chosen from the style library (an edit recipe). */
  recipe?: string;
  /** Tempo of the music; when set, every cut and transition lands on this beat grid. */
  musicBpm?: number;
  /** Requested video length in seconds. The edit is made to match it exactly. */
  totalSeconds?: number;
}

/** "Spice Garden" -> two-colour parts: all words white, the last word in the accent colour. */
export function headlineParts(text: string): Headline["parts"] {
  const words = text.split(/\s+/).filter(Boolean);
  return words.map((w, i) => ({ text: w, accent: words.length > 1 && i === words.length - 1 }));
}

const MIN_CUT = 0.45;
/** The join from the last shot into the end card is a 0.15 s fade; the shots run this much longer to compensate. */
const END_JOIN = 0.15;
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
      const want = between(recipe.transitionSec);
      const secs = next.sameSourceAsPrev ? 0 : Number(Math.max(0.04, Math.min(want, shorter * 0.35)).toFixed(3));
      const kind = next.sameSourceAsPrev ? "cut" : recipe.transitions[Math.floor(rnd() * recipe.transitions.length)];
      transitions.push({ kind, seconds: secs });
      t += dur - secs;
    }
  });
  return { clips: items.map((i) => i.clip), transitions, starts };
}

/** Splits `total` beats among shots in proportion to their seconds (largest remainder). */
function allocateBeats(seconds: number[], total: number): number[] {
  const sum = seconds.reduce((a, b) => a + b, 0) || 1;
  const raw = seconds.map((s) => (s / sum) * total);
  const base = raw.map((r) => Math.max(1, Math.floor(r)));
  let left = total - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) base[order[k].i]++;
  for (let k = order.length - 1; left < 0 && k >= 0; k--) { while (base[order[k].i] > 1 && left < 0) { base[order[k].i]--; left++; } if (k === 0 && left < 0) break; }
  return base;
}

/**
 * Beat-matched montage. Every cut length is a whole number of beats and every transition ends on a
 * beat, so the picture moves with the music. The video is exactly `targetSec` long: each shot's
 * source footage is stretched or squeezed slightly (speed 0.8 to 1.3) to fill its beats, so no
 * still image is ever needed to fill time.
 */
export function buildBeatMontage(
  ordered: PlanShot[], recipe: EditRecipe, bpm: number, targetSec: number, seed: string,
): { clips: EditClip[]; transitions: EditTransition[]; starts: number[]; sfx: Array<{ atSec: number; kind: "whoosh" | "thump" }> } {
  const rnd = seededRandom(seed);
  const beat = 60 / bpm;
  const totalBeats = Math.max(ordered.length, Math.round(targetSec / beat));
  const perShot = allocateBeats(ordered.map((s) => s.seconds), totalBeats);
  const focusPool = [{ x: 0.5, y: 0.5 }, { x: 0.15, y: 0.25 }, { x: 0.85, y: 0.3 }, { x: 0.2, y: 0.8 }, { x: 0.8, y: 0.75 }, { x: 0.5, y: 0.15 }];
  const pickBeats = (left: number): number => {
    const lo = recipe.cutBeats[0], hi = recipe.cutBeats[1];
    const n = lo + Math.floor(rnd() * (hi - lo + 1));
    return left - n < lo && left - n > 0 ? left : Math.min(n, left);
  };

  interface Cut { seg: number; beats: number; first: boolean }
  const cuts: Cut[] = [];
  ordered.forEach((_, seg) => {
    let left = perShot[seg];
    let first = true;
    while (left > 0) { const b = pickBeats(left); cuts.push({ seg, beats: b, first }); left -= b; first = false; }
  });

  // Boundary times on the beat grid; the very last boundary is the exact end of the video.
  const bound: number[] = [];
  let acc = 0;
  cuts.forEach((c, i) => { acc += c.beats; bound.push(i === cuts.length - 1 ? targetSec : acc * beat); });

  // Transition after each cut, shorter than half a beat so it finishes on the beat.
  const trans: EditTransition[] = [];
  const sfx: Array<{ atSec: number; kind: "whoosh" | "thump" }> = [];
  let beatCount = 0;
  cuts.forEach((c, i) => {
    beatCount += c.beats;
    if (i === cuts.length - 1) return;
    const next = cuts[i + 1];
    const sameShot = next.seg === c.seg;
    const strong = beatCount % 4 === 0;
    let kind: EditTransition["kind"] = "cut";
    let secs = 0;
    if (!sameShot) {
      kind = recipe.flash && strong ? "fadewhite" : recipe.transitions[Math.floor(rnd() * recipe.transitions.length)];
      secs = Math.min(beat * 0.5, recipe.transitionSec[0] + (recipe.transitionSec[1] - recipe.transitionSec[0]) * rnd());
    }
    secs = kind === "cut" ? 0 : Number(Math.max(0.06, Math.min(secs, c.beats * beat * 0.45)).toFixed(3));
    trans.push({ kind, seconds: secs });
    if (!sameShot) sfx.push({ atSec: Number(Math.max(0, bound[i] - secs - 0.06).toFixed(3)), kind: "whoosh" });
    if (!sameShot && recipe.flash && strong) sfx.push({ atSec: Number(bound[i].toFixed(3)), kind: "thump" });
  });

  // Each cut's length on the timeline = its beat span + the overlap of the transition before it.
  const timeline = cuts.map((_, i) => (bound[i] - (i === 0 ? 0 : bound[i - 1])) + (i === 0 ? 0 : trans[i - 1].seconds));
  const starts: number[] = ordered.map(() => 0);
  const clips: EditClip[] = [];
  const consumed: number[] = ordered.map(() => 0);
  const shotTimeline = ordered.map((_, seg) => cuts.reduce((a, c, i) => a + (c.seg === seg ? timeline[i] : 0), 0));
  cuts.forEach((c, i) => {
    const shot = ordered[c.seg];
    if (shot.shot_type === "image_motion") {
      // A real photo (e.g. the shop front with its sign) stays exact: the editor pushes in on it. The AI never touches it.
      const k0 = clips.filter((x) => x.path === shot.output_url).length;
      if (c.first) starts[c.seg] = Number((i === 0 ? 0 : bound[i - 1] - trans[i - 1].seconds).toFixed(2));
      clips.push({
        path: shot.output_url as string, inSec: 0, outSec: Number(timeline[i].toFixed(3)), hasAudio: false, still: true,
        zoom: k0 % 2 === 0 ? { from: 1.0, to: 1.16 } : { from: 1.12, to: 1.3 },
        focus: k0 % 2 === 0 ? { x: 0.55, y: 0.4 } : { x: 0.6, y: 0.3 },
      });
      return;
    }
    // One speed per shot, so its footage fills exactly the beats it was given.
    const speed = Math.min(1.3, Math.max(0.8, shot.seconds / (shotTimeline[c.seg] || 1)));
    const window = timeline[i] * speed;
    const inSec = Math.min(consumed[c.seg], Math.max(0, shot.seconds - 0.2));
    const outSec = Math.min(shot.seconds, inSec + window);
    consumed[c.seg] = outSec;
    const k = clips.filter((x) => x.path === shot.output_url).length;
    const punchIn = k % 2 === 1;
    const z0 = punchIn ? recipe.punch[0] + (recipe.punch[1] - recipe.punch[0]) * rnd() : 1.0;
    const z1 = punchIn ? z0 + 0.08 : 1.0 + (recipe.punch[0] - 1) * 0.6;
    if (c.first) starts[c.seg] = Number((i === 0 ? 0 : bound[i - 1] - trans[i - 1].seconds).toFixed(2));
    clips.push({
      path: shot.output_url as string, inSec: Number(inSec.toFixed(3)), outSec: Number(Math.max(inSec + 0.1, outSec).toFixed(3)),
      hasAudio: false, speed: Number(((Math.max(inSec + 0.1, outSec) - inSec) / timeline[i]).toFixed(4)),
      zoom: k % 2 === 0 ? { from: z0, to: z1 } : { from: z1, to: z0 },
      focus: focusPool[Math.floor(rnd() * focusPool.length)],
    });
  });
  return { clips, transitions: trans, starts, sfx };
}

export function buildBasicEditPlan(shots: PlanShot[], extras: JobPlanExtras = {}): EditPlan | null {
  const ordered = [...shots].sort((a, b) => a.idx - b.idx);
  if (!ordered.length || ordered.some((s) => !s.output_url)) return null;
  const recipe = pickRecipe(extras.stylePack, extras.recipe);
  const seed = extras.seed ?? "default";
  // With a known music tempo the edit is cut to the beat and made exactly the requested length.
  const endSec = extras.endCard?.lines?.length ? (extras.endCard.seconds > 0 ? extras.endCard.seconds : 2.5) : 0;
  const targetSec = extras.totalSeconds && extras.totalSeconds > 0 ? Number((extras.totalSeconds - endSec + (endSec ? END_JOIN : 0)).toFixed(3)) : ordered.reduce((a, s) => a + s.seconds, 0);
  const beatMontage = extras.musicBpm && extras.musicBpm > 40 && extras.musicBpm < 220 ? buildBeatMontage(ordered, recipe, extras.musicBpm, targetSec, seed) : null;
  const montage = beatMontage ?? { ...buildMontage(ordered, recipe, extras.cutaways ?? [], seed), sfx: [] as Array<{ atSec: number; kind: "whoosh" | "thump" }> };
  const plan: EditPlan = {
    width: 1080,
    height: 1920,
    fps: 30,
    clips: montage.clips,
    transitions: montage.transitions,
    captions: extras.captions ?? [],
    ...(beatMontage ? { bpm: extras.musicBpm, sfx: beatMontage.sfx } : {}),
  };
  // Headlines come from the script's per-shot overlay text, timed where each shot starts on the final timeline.
  const headlines: Headline[] = [];
  ordered.forEach((s, i) => {
    const text = extras.script?.shots?.[s.idx]?.overlayText?.trim();
    if (text) headlines.push({ atSec: Number((montage.starts[i] + 0.25).toFixed(2)), durSec: Math.max(0.8, s.seconds - 0.7), parts: headlineParts(text), ...(extras.textMode && extras.textMode !== "bold" ? { lux: true, durSec: Math.max(1, s.seconds - 0.4) } : {}) });
  });
  if (headlines.length) plan.headlines = headlines;
  if (extras.grade !== undefined) plan.grade = extras.grade;
  if (extras.theme) plan.theme = extras.theme;
  if (extras.typeLook) plan.typeLook = extras.typeLook;
  if (extras.endCard?.lines?.length) plan.endCard = { lines: extras.endCard.lines, seconds: extras.endCard.seconds > 0 ? extras.endCard.seconds : 2.5, accent: extras.endCard.accent, bg: extras.endCard.bg, anim: extras.endCard.anim };
  if (extras.voice?.url && extras.voice.segments?.length) {
    plan.voice = { path: extras.voice.url, segments: extras.voice.segments, gain: extras.voice.gain };
  }
  if (extras.music?.url) plan.music = { path: extras.music.url, gain: extras.music.gain };
  return plan;
}
