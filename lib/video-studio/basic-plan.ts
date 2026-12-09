/**
 * Builds a first edit plan from a job's finished shots plus the optional
 * extras stored on the job (captions, voice, music, grade). The planner that
 * fills job.plan comes later; this only reads what is there.
 */
import type { EditCaption, EditPlan, EndCard, Headline, VoiceSegment } from "./edit-plan";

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
}

const JOIN_FADE = 0.15;

/** "Spice Garden" -> two-colour parts: all words white, the last word in the accent colour. */
export function headlineParts(text: string): Headline["parts"] {
  const words = text.split(/\s+/).filter(Boolean);
  return words.map((w, i) => ({ text: w, accent: words.length > 1 && i === words.length - 1 }));
}

export function buildBasicEditPlan(shots: PlanShot[], extras: JobPlanExtras = {}): EditPlan | null {
  const ordered = [...shots].sort((a, b) => a.idx - b.idx);
  if (!ordered.length || ordered.some((s) => !s.output_url)) return null;
  const plan: EditPlan = {
    width: 1080,
    height: 1920,
    fps: 30,
    // Slow push-in on even shots, pull-out on odd ones, so the cuts keep moving.
    clips: ordered.map((s, i) => ({
      path: s.output_url as string, inSec: 0, outSec: s.seconds, hasAudio: false, still: s.shot_type === "image_motion",
      zoom: i % 2 === 0 ? { from: 1.0, to: 1.1 } : { from: 1.1, to: 1.0 },
    })),
    captions: extras.captions ?? [],
  };
  // Headlines come from the script's per-shot overlay text, timed on the final timeline.
  const headlines: Headline[] = [];
  let start = 0;
  ordered.forEach((s, i) => {
    const text = extras.script?.shots?.[s.idx]?.overlayText?.trim();
    if (text) headlines.push({ atSec: Number((start + 0.25).toFixed(2)), durSec: Math.max(0.8, s.seconds - 0.7), parts: headlineParts(text) });
    start += s.seconds - (i < ordered.length - 1 ? JOIN_FADE : 0);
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
