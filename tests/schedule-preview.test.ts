import { describe, expect, it } from "vitest";
import { computePreview } from "../lib/workflows/schedulePreview";

// Mon 7 Dec 2026, 15:30 in Asia/Calcutta (= 10:00 UTC)
const NOW = new Date("2026-12-07T10:00:00Z");
const base = { timezone: "Asia/Calcutta", duration: "1_month", now: NOW };

describe("computePreview", () => {
  it("skips today when the time has already passed", () => {
    const p = computePreview({ ...base, days: ["Monday"], times: ["09:00"] });
    expect(p.skipsToday).toBe(true);
    expect(p.first?.dateKey).toBe("2026-12-14");
    expect(p.first?.label).toBe("Mon 14 Dec, 09:00");
  });

  it("uses today when the time is still ahead", () => {
    const p = computePreview({ ...base, days: ["Monday"], times: ["18:00"] });
    expect(p.skipsToday).toBe(false);
    expect(p.first?.dateKey).toBe("2026-12-07");
  });

  it("counts posts across the duration", () => {
    const p = computePreview({ ...base, days: ["Monday", "Thursday"], times: ["18:00", "20:00"] });
    // 7 Dec..7 Jan inclusive: Mondays 7,14,21,28,4 + Thursdays 10,17,24,31,7 = 10 days x 2 times
    expect(p.totalPosts).toBe(20);
    expect(p.last?.dateKey).toBe("2027-01-07");
  });

  it("has no total for unlimited workflows", () => {
    const p = computePreview({ ...base, duration: "unlimited", days: ["Friday"], times: ["10:00"] });
    expect(p.totalPosts).toBeNull();
    expect(p.last).toBeNull();
    expect(p.first?.dateKey).toBe("2026-12-11");
  });

  it("handles empty input and bad timezones", () => {
    expect(computePreview({ ...base, days: [], times: [] }).first).toBeNull();
    expect(computePreview({ ...base, timezone: "Nope/Nowhere", days: ["Tuesday"], times: ["09:00"] }).first).not.toBeNull();
  });

  it("labels every-day schedules", () => {
    const all = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    expect(computePreview({ ...base, days: all, times: ["09:00"] }).daysLabel).toBe("Every day");
  });
});
