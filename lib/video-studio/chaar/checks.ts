// Chaar: own measurements. Pure maths on numbers we can read from a video, no model calls, no cost.

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio between two #rrggbb colours (1 to 21). Null for a bad colour. */
export function contrastRatio(a: string, b: string): number | null {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  if (!x || !y) return null;
  const la = luminance(x);
  const lb = luminance(y);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export type Check = { score: number; hardFail?: string; issues: string[] };

/** Text must be easy to read: 4.5 or more is full marks, under 3 is unreadable (hard fail). */
export function textContrastCheck(ratio: number | null): Check {
  if (ratio === null) return { score: 0, hardFail: "unreadable_text", issues: ["colour could not be read"] };
  if (ratio >= 4.5) return { score: 100, issues: [] };
  if (ratio < 3) return { score: 0, hardFail: "unreadable_text", issues: [`contrast ${ratio} is under 3`] };
  const score = Math.round(60 + ((ratio - 3) / 1.5) * 35);
  return { score, issues: [`contrast ${ratio} is under 4.5`] };
}

/** Loudness: aim for -14 LUFS. True peak above -1 dB means the audio may clip (hard fail). */
export function loudnessCheck(lufs: number, truePeakDb: number): Check {
  const issues: string[] = [];
  let score = 100;
  const off = Math.abs(lufs - -14);
  if (off > 1) {
    score -= Math.min(60, Math.round((off - 1) * 10));
    issues.push(`loudness ${lufs} LUFS is ${Math.round(off * 10) / 10} from -14`);
  }
  if (truePeakDb > -1) {
    issues.push(`true peak ${truePeakDb} dB is above -1`);
    return { score: Math.min(score, 40), hardFail: "clipped_audio", issues };
  }
  return { score: Math.max(0, score), issues };
}

/** Frames that are almost fully black or white signal a blank scene (hard fail).
 *  Brightness is the 0-255 luma average of a frame; video black is about 16 and white about 235. */
export function blankFrameCheck(meanBrightnessByFrame: number[]): Check {
  const bad = meanBrightnessByFrame.filter((v) => v < 18 || v > 238).length;
  if (bad === 0) return { score: 100, issues: [] };
  return { score: 0, hardFail: "blank_frame", issues: [`${bad} blank frame(s)`] };
}

/** Short-video platforms: vertical 9:16, 6 to 60 seconds, with sound. */
export function platformCheck(v: { width: number; height: number; seconds: number; hasAudio: boolean }): Check {
  const issues: string[] = [];
  const ratio = v.width / v.height;
  if (Math.abs(ratio - 9 / 16) > 0.02) issues.push(`shape ${v.width}x${v.height} is not 9:16`);
  if (v.seconds < 6 || v.seconds > 60) issues.push(`length ${v.seconds}s is outside 6 to 60`);
  if (!v.hasAudio) issues.push("no audio track");
  return { score: issues.length === 0 ? 100 : 0, issues };
}
