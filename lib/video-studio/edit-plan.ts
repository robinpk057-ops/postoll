/**
 * Edit plan -> ffmpeg command (Phase 2, render stage core).
 * A video's whole edit is DATA (EditPlan). This pure module turns it into an
 * ffmpeg argument list and an ASS caption file. It has no I/O, so it is easy
 * to test, and the same plan always renders the same video.
 */

export interface EditClip {
  path: string;
  inSec: number;
  outSec: number;
  hasAudio: boolean;
}

export type TransitionKind = "fade" | "smoothleft" | "smoothright" | "wipeleft" | "dissolve" | "fadeblack" | "slideleft";

export interface EditTransition {
  kind: TransitionKind;
  seconds: number;
}

export interface CaptionWord {
  text: string;
  /** Seconds from the start of this caption phrase. */
  startSec: number;
  endSec: number;
}

export interface EditCaption {
  /** When the phrase appears on the video timeline. */
  atSec: number;
  words: CaptionWord[];
}

export interface VoiceSegment {
  inSec: number;
  outSec: number;
  atSec: number;
}

export interface EditPlan {
  width: number;
  height: number;
  fps: number;
  clips: EditClip[];
  /** One per join; missing entries default to a short fade. */
  transitions?: EditTransition[];
  /** ffmpeg video filter string for the colour grade, or null. */
  grade?: string | null;
  captions?: EditCaption[];
  captionStyle?: { fontName: string; fontSize: number; marginV: number };
  voice?: { path: string; segments: VoiceSegment[]; gain?: number };
  music?: { path: string; gain?: number };
  /** Volume of the clips' own sound (0 to 1). */
  nativeAudioGain?: number;
}

export const DEFAULT_GRADE = "eq=contrast=1.06:saturation=1.12:gamma=0.98,unsharp=5:5:0.5:5:5:0.0,vignette=PI/6";
const SAME_SCENE_FADE: EditTransition = { kind: "fade", seconds: 0.15 };

export function validatePlan(p: EditPlan): string[] {
  const errs: string[] = [];
  if (!p.clips.length) errs.push("no clips");
  p.clips.forEach((c, i) => {
    if (!(c.outSec > c.inSec)) errs.push(`clip ${i}: out must be after in`);
  });
  const tr = resolvedTransitions(p);
  tr.forEach((t, i) => {
    const a = p.clips[i] ? p.clips[i].outSec - p.clips[i].inSec : 0;
    const b = p.clips[i + 1] ? p.clips[i + 1].outSec - p.clips[i + 1].inSec : 0;
    if (t.seconds <= 0 || t.seconds >= Math.min(a, b)) errs.push(`transition ${i}: must be shorter than both clips`);
  });
  if (p.width <= 0 || p.height <= 0 || p.fps <= 0) errs.push("bad size or fps");
  return errs;
}

export function resolvedTransitions(p: EditPlan): EditTransition[] {
  return p.clips.slice(1).map((_, i) => p.transitions?.[i] ?? SAME_SCENE_FADE);
}

export function totalDuration(p: EditPlan): number {
  const tr = resolvedTransitions(p);
  const sum = p.clips.reduce((a, c) => a + (c.outSec - c.inSec), 0);
  return Number((sum - tr.reduce((a, t) => a + t.seconds, 0)).toFixed(3));
}

const assTime = (s: number): string =>
  `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;

const cleanAss = (t: string): string => t.replace(/[{}\\\r\n]/g, " ").trim();

/** Word-by-word karaoke captions: spoken words turn yellow. */
export function buildAss(p: EditPlan): string {
  const st = p.captionStyle ?? { fontName: "Poppins", fontSize: 104, marginV: 420 };
  const lines = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${p.width}`, `PlayResY: ${p.height}`, "",
    "[V4+ Styles]",
    "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
    `Style: Cap,${cleanAss(st.fontName)},${Math.round(st.fontSize)},&H0000DCFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,8,3,2,60,60,${Math.round(st.marginV)},1`,
    "", "[Events]",
    "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
  ];
  for (const cap of p.captions ?? []) {
    if (!cap.words.length) continue;
    const last = cap.words[cap.words.length - 1];
    const start = cap.atSec;
    const end = cap.atSec + last.endSec + 0.6; // hold the phrase a moment after the last word
    let text = "";
    cap.words.forEach((w, j) => {
      const next = j < cap.words.length - 1 ? cap.words[j + 1].startSec : w.endSec;
      const cs = Math.max(8, Math.round((Math.min(next, w.startSec + 0.9) - w.startSec) * 100));
      text += `{\\k${cs}}${cleanAss(w.text)} `;
    });
    lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Cap,,0,0,0,,{\\fad(100,140)\\fscx80\\fscy80\\t(0,160,\\fscx100\\fscy100)}${text.trim()}`);
  }
  return lines.join("\n");
}

const f = (n: number): string => Number(n.toFixed(3)).toString();

export interface FfmpegBuild {
  args: string[];
  durationSec: number;
}

/**
 * Builds the full ffmpeg argument list. Input order: the clips, then the
 * voice file (if any), then the music file (if any).
 */
export function buildFfmpegArgs(
  p: EditPlan,
  io: { assPath: string; fontsDir: string; outPath: string },
): FfmpegBuild {
  const errs = validatePlan(p);
  if (errs.length) throw new Error(`Invalid edit plan: ${errs.join("; ")}`);

  const args: string[] = ["-y", "-v", "error"];
  const vf: string[] = [];
  const af: string[] = [];
  const nativeGain = p.nativeAudioGain ?? 0.35;
  const durs = p.clips.map((c) => c.outSec - c.inSec);

  p.clips.forEach((c, i) => {
    args.push("-i", c.path);
    vf.push(
      `[${i}:v]trim=${f(c.inSec)}:${f(c.outSec)},setpts=PTS-STARTPTS,scale=${p.width}:${p.height}:flags=lanczos:force_original_aspect_ratio=increase,crop=${p.width}:${p.height},setsar=1,fps=${p.fps},format=yuv420p[v${i}]`,
    );
    af.push(
      c.hasAudio
        ? `[${i}:a]atrim=${f(c.inSec)}:${f(c.outSec)},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,volume=${nativeGain}[a${i}]`
        : `anullsrc=r=44100:cl=stereo,atrim=0:${f(durs[i])},asetpts=PTS-STARTPTS[a${i}]`,
    );
  });

  const tr = resolvedTransitions(p);
  let cur = "v0";
  let t = durs[0];
  tr.forEach((x, i) => {
    const off = t - x.seconds;
    vf.push(`[${cur}][v${i + 1}]xfade=transition=${x.kind}:duration=${f(x.seconds)}:offset=${f(off)}[x${i + 1}]`);
    cur = `x${i + 1}`;
    t = off + durs[i + 1];
  });
  const total = totalDuration(p);

  let acur = "a0";
  tr.forEach((x, i) => {
    af.push(`[${acur}][a${i + 1}]acrossfade=d=${f(x.seconds)}[ax${i + 1}]`);
    acur = `ax${i + 1}`;
  });

  let nextInput = p.clips.length;
  const mixLabels = [`[${acur}]`];
  let voiceLabel: string | null = null;

  if (p.voice && p.voice.segments.length) {
    const vi = nextInput++;
    args.push("-i", p.voice.path);
    const parts = p.voice.segments.map((s, k) => {
      const ms = Math.round(s.atSec * 1000);
      af.push(`[${vi}:a]atrim=${f(s.inSec)}:${f(s.outSec)},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[vp${k}]`);
      return `[vp${k}]`;
    });
    af.push(`${parts.join("")}amix=inputs=${parts.length}:normalize=0,apad=whole_dur=${f(total)},atrim=0:${f(total)},volume=${p.voice.gain ?? 1.6},asplit=2[vo1][vo2]`);
    voiceLabel = "[vo2]";
    mixLabels.push("[vo1]");
  }

  if (p.music) {
    const mi = nextInput++;
    args.push("-i", p.music.path);
    af.push(`[${mi}:a]atrim=0:${f(total)},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,afade=t=in:d=1.0,afade=t=out:st=${f(Math.max(0, total - 2))}:d=2,volume=${p.music.gain ?? 0.55}[mus]`);
    if (voiceLabel) {
      af.push(`[mus]${voiceLabel}sidechaincompress=threshold=0.02:ratio=10:attack=15:release=500[musd]`);
      mixLabels.push("[musd]");
    } else {
      mixLabels.push("[mus]");
    }
  }

  af.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:normalize=0,atrim=0:${f(total)},loudnorm=I=-14:TP=-1.5:LRA=11[aout]`);

  const esc = (s: string): string => s.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
  const grade = p.grade === undefined ? DEFAULT_GRADE : p.grade;
  const capFilter = (p.captions ?? []).length
    ? `ass=filename=${esc(io.assPath)}:fontsdir=${esc(io.fontsDir)}`
    : null;
  vf.push(`[${cur}]${[grade, capFilter].filter(Boolean).join(",") || "null"}[vout]`);

  args.push(
    "-filter_complex", [...vf, ...af].join(";"),
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", io.outPath,
  );
  return { args, durationSec: total };
}
