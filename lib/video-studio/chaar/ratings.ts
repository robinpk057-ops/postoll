// Chaar: human ratings and calibration. Robin (and native-speaker raters) mark videos pass or fail.
// We compare those marks with the judge's verdicts before any pass mark is raised.

import type { ReasonCode } from "./reasons.ts";

export type Rating = {
  videoId: string;
  pass: boolean;
  reason?: ReasonCode;
  /** Every reason picked, main one first. */
  reasons?: ReasonCode[];
  /** The rater's own words. */
  note?: string;
  rater: string;
  language: string;
  at: string;
};

export type Calibration = {
  rated: number;
  agreement: number;
  /** Judge said pass, human said fail. The dangerous kind. */
  falsePasses: number;
  falsePassRate: number;
  /** Judge said fail, human said pass. Costs money, not quality. */
  falseFails: number;
};

export function calibrate(judgePass: Record<string, boolean>, ratings: Rating[]): Calibration {
  let rated = 0;
  let agree = 0;
  let falsePasses = 0;
  let falseFails = 0;
  for (const r of ratings) {
    const j = judgePass[r.videoId];
    if (j === undefined) continue;
    rated++;
    if (j === r.pass) agree++;
    else if (j && !r.pass) falsePasses++;
    else falseFails++;
  }
  return {
    rated,
    agreement: rated ? Math.round((agree / rated) * 1000) / 1000 : 0,
    falsePasses,
    falsePassRate: rated ? Math.round((falsePasses / rated) * 1000) / 1000 : 0,
    falseFails,
  };
}

/** Marks may only go up when enough videos are rated and the judge rarely lets a bad one through. */
export function readyToRaiseMarks(c: Calibration, minRated = 50, minAgreement = 0.9, maxFalsePassRate = 0.05): boolean {
  return c.rated >= minRated && c.agreement >= minAgreement && c.falsePassRate <= maxFalsePassRate;
}
