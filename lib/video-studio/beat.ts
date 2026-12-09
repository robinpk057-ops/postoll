/**
 * Finds the tempo and the first beat of a music track, so cuts can land on the beat.
 * Pure maths on mono samples; the render step decodes the track and calls this.
 */
export interface TempoResult {
  bpm: number;
  /** Seconds into the track where the first beat falls. */
  firstBeatSec: number;
  /** 0..1, how clearly periodic the track is. Low means do not trust it. */
  confidence: number;
}

const HOP = 128;

/** Positive change in loudness per hop: peaks where drums hit. */
function onsetEnvelope(x: Float32Array): Float64Array {
  const n = Math.floor(x.length / HOP);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) s += x[j] * x[j];
    e[i] = Math.log1p(40 * Math.sqrt(s / HOP));
  }
  const d = new Float64Array(n);
  let mean = 0;
  for (let i = 1; i < n; i++) { d[i] = Math.max(0, e[i] - e[i - 1]); mean += d[i]; }
  mean /= Math.max(1, n - 1);
  for (let i = 0; i < n; i++) d[i] -= mean;
  return d;
}

function autocorrAt(d: Float64Array, lag: number): number {
  const l0 = Math.floor(lag);
  const f = lag - l0;
  const at = (L: number): number => {
    let s = 0;
    for (let i = 0; i + L < d.length; i++) s += d[i] * d[i + L];
    return s;
  };
  return at(l0) * (1 - f) + at(l0 + 1) * f;
}

export function detectTempo(x: Float32Array, sampleRate: number, minBpm = 80, maxBpm = 170): TempoResult {
  const d = onsetEnvelope(x);
  const fs = sampleRate / HOP;
  let best = { bpm: 0, score: -Infinity };
  let total = 0;
  const scores: Array<[number, number]> = [];
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.25) {
    const period = (60 / bpm) * fs;
    // Comb score: the pulse should repeat at 1, 2, 3 and 4 beats.
    const sc = autocorrAt(d, period) + 0.7 * autocorrAt(d, 2 * period) + 0.5 * autocorrAt(d, 3 * period) + 0.5 * autocorrAt(d, 4 * period);
    scores.push([bpm, sc]);
    total += Math.abs(sc);
    if (sc > best.score) best = { bpm, score: sc };
  }
  const period = (60 / best.bpm) * fs;
  // Find where beats fall: the phase whose beats collect the most onset energy.
  let bestPhase = 0;
  let bestSum = -Infinity;
  const steps = Math.max(1, Math.floor(period));
  for (let ph = 0; ph < steps; ph++) {
    let s = 0;
    for (let t = ph; t < d.length; t += period) s += d[Math.floor(t)];
    if (s > bestSum) { bestSum = s; bestPhase = ph; }
  }
  const mean = total / Math.max(1, scores.length);
  const confidence = Math.max(0, Math.min(1, mean > 0 ? (best.score - mean) / (Math.abs(best.score) + mean) : 0));
  return { bpm: Number(best.bpm.toFixed(2)), firstBeatSec: Number(((bestPhase * HOP) / sampleRate).toFixed(3)), confidence };
}
