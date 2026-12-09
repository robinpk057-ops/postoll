/**
 * Budget guard (Phase 1, slice 2). Pure decision logic: given what has been
 * spent and the caps, may the next paid call run? No database, no network.
 * Call it BEFORE every paid generation, with the model's estimated cost.
 */

export interface BudgetState {
  /** Estimated cost of the call about to be made, in USD. */
  nextCostUsd: number;
  /** Already spent on this video (actual, or estimate while in flight). */
  videoSpentUsd: number;
  videoCapUsd: number;
  userDaySpentUsd: number;
  userDayCapUsd: number;
  globalDaySpentUsd: number;
  globalDayCapUsd: number;
}

export type BudgetDecision =
  | { ok: true }
  | { ok: false; reason: "video_cap" | "user_daily_cap" | "global_daily_cap" | "invalid_cost"; message: string };

const usd = (n: number): string => `$${n.toFixed(2)}`;

export function checkBudget(s: BudgetState): BudgetDecision {
  if (!Number.isFinite(s.nextCostUsd) || s.nextCostUsd < 0) {
    return { ok: false, reason: "invalid_cost", message: "Cost estimate is missing or invalid." };
  }
  if (s.videoSpentUsd + s.nextCostUsd > s.videoCapUsd) {
    return {
      ok: false,
      reason: "video_cap",
      message: `This video would reach ${usd(s.videoSpentUsd + s.nextCostUsd)}, over its ${usd(s.videoCapUsd)} cap.`,
    };
  }
  if (s.userDaySpentUsd + s.nextCostUsd > s.userDayCapUsd) {
    return {
      ok: false,
      reason: "user_daily_cap",
      message: `This account would reach ${usd(s.userDaySpentUsd + s.nextCostUsd)} today, over its ${usd(s.userDayCapUsd)} daily cap.`,
    };
  }
  if (s.globalDaySpentUsd + s.nextCostUsd > s.globalDayCapUsd) {
    return {
      ok: false,
      reason: "global_daily_cap",
      message: `System spend would reach ${usd(s.globalDaySpentUsd + s.nextCostUsd)} today, over the ${usd(s.globalDayCapUsd)} daily cap.`,
    };
  }
  return { ok: true };
}

/** Plan-based per-video caps in USD, set above the planned cost of a full video. */
export const VIDEO_CAP_USD = {
  standard: 2.5,
  premium: 4.0,
} as const;

/** Default daily caps. Override with env in production. */
export function dailyCaps(env: Record<string, string | undefined> = process.env): {
  userDayCapUsd: number;
  globalDayCapUsd: number;
} {
  const num = (v: string | undefined, fallback: number): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    userDayCapUsd: num(env.VIDEO_USER_DAILY_CAP_USD, 6),
    globalDayCapUsd: num(env.VIDEO_GLOBAL_DAILY_CAP_USD, 25),
  };
}
