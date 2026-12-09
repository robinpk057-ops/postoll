/**
 * Builds a first edit plan from a job's finished shots plus the optional
 * extras stored on the job (captions, voice, music, grade). The planner that
 * fills job.plan comes later; this only reads what is there.
 */
import type { EditCaption, EditPlan, EndCard, VoiceSegment } from "./edit-plan";

export interface PlanShot {
  idx: number;
  seconds: number;
  output_url: string | null;
}

export interface JobPlanExtras {
  captions?: EditCaption[];
  voice?: { url: string; segments: VoiceSegment[]; gain?: number };
  music?: { url: string; gain?: number };
  grade?: string | null;
  endCard?: EndCard;
}

export function buildBasicEditPlan(shots: PlanShot[], extras: JobPlanExtras = {}): EditPlan | null {
  const ordered = [...shots].sort((a, b) => a.idx - b.idx);
  if (!ordered.length || ordered.some((s) => !s.output_url)) return null;
  const plan: EditPlan = {
    width: 1080,
    height: 1920,
    fps: 30,
    clips: ordered.map((s) => ({ path: s.output_url as string, inSec: 0, outSec: s.seconds, hasAudio: false })),
    captions: extras.captions ?? [],
  };
  if (extras.grade !== undefined) plan.grade = extras.grade;
  if (extras.endCard?.lines?.length) plan.endCard = { lines: extras.endCard.lines, seconds: extras.endCard.seconds > 0 ? extras.endCard.seconds : 2.5 };
  if (extras.voice?.url && extras.voice.segments?.length) {
    plan.voice = { path: extras.voice.url, segments: extras.voice.segments, gain: extras.voice.gain };
  }
  if (extras.music?.url) plan.music = { path: extras.music.url, gain: extras.music.gain };
  return plan;
}
