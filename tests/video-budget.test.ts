import { describe, expect, it } from "vitest";
import { checkBudget, dailyCaps, type BudgetState } from "../lib/video-studio/budget";

const base: BudgetState = {
  nextCostUsd: 0.4,
  videoSpentUsd: 0,
  videoCapUsd: 2.5,
  userDaySpentUsd: 0,
  userDayCapUsd: 6,
  globalDaySpentUsd: 0,
  globalDayCapUsd: 25,
};

describe("budget guard", () => {
  it("allows a call inside every cap", () => {
    expect(checkBudget(base)).toEqual({ ok: true });
  });
  it("blocks at the per-video cap", () => {
    const r = checkBudget({ ...base, videoSpentUsd: 2.2 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("video_cap");
  });
  it("blocks at the user daily cap", () => {
    const r = checkBudget({ ...base, userDaySpentUsd: 5.8 });
    if (!r.ok) expect(r.reason).toBe("user_daily_cap");
    expect(r.ok).toBe(false);
  });
  it("blocks at the global daily cap", () => {
    const r = checkBudget({ ...base, globalDaySpentUsd: 24.9 });
    if (!r.ok) expect(r.reason).toBe("global_daily_cap");
    expect(r.ok).toBe(false);
  });
  it("allows a call that lands exactly on the cap", () => {
    expect(checkBudget({ ...base, videoSpentUsd: 2.1 }).ok).toBe(true);
  });
  it("rejects a bad estimate", () => {
    expect(checkBudget({ ...base, nextCostUsd: NaN }).ok).toBe(false);
    expect(checkBudget({ ...base, nextCostUsd: -1 }).ok).toBe(false);
  });
  it("reads daily caps from env with safe defaults", () => {
    expect(dailyCaps({})).toEqual({ userDayCapUsd: 4, globalDayCapUsd: 10 });
    expect(dailyCaps({ VIDEO_USER_DAILY_CAP_USD: "3", VIDEO_GLOBAL_DAILY_CAP_USD: "abc" })).toEqual({
      userDayCapUsd: 3,
      globalDayCapUsd: 10,
    });
  });
});
