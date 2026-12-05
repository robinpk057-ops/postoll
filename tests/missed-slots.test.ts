import { describe, expect, it } from "vitest";
import { findMissedSlots } from "../lib/watchdog/missedSlots";

// Saturday 2026-12-05 13:45 IST == 08:15 UTC
const NOW = new Date("2026-12-05T08:15:00Z");
const tz = new Map<string, string | null>([["wf1", "Asia/Kolkata"]]);

const slot = (over: Partial<{ id: string; workflow_id: string; day_of_week: number; post_time: string; enabled: boolean | null }> = {}) => ({
  id: "s1",
  workflow_id: "wf1",
  day_of_week: 6,
  post_time: "13:00:00",
  enabled: true as boolean | null,
  ...over,
});
const wf = [{ id: "wf1", active: true as boolean | null }];

describe("findMissedSlots", () => {
  it("flags an enabled slot that is 45 minutes late with no run (the 13:00 incident)", () => {
    const out = findMissedSlots({ now: NOW, slots: [slot()], workflows: wf, timezoneByWorkflow: tz, runs: [] });
    expect(out).toHaveLength(1);
    expect(out[0].minutesLate).toBe(45);
    expect(out[0].runDate).toBe("2026-12-05");
  });

  it("does not flag when a run exists for that slot and date", () => {
    const out = findMissedSlots({
      now: NOW, slots: [slot()], workflows: wf, timezoneByWorkflow: tz,
      runs: [{ schedule_slot_id: "s1", run_date: "2026-12-05" }],
    });
    expect(out).toHaveLength(0);
  });

  it("does not flag a slot that is only 10 minutes late (still inside the scheduler window)", () => {
    const out = findMissedSlots({ now: NOW, slots: [slot({ post_time: "13:35:00" })], workflows: wf, timezoneByWorkflow: tz, runs: [] });
    expect(out).toHaveLength(0);
  });

  it("ignores disabled slots, inactive workflows and other weekdays", () => {
    expect(findMissedSlots({ now: NOW, slots: [slot({ enabled: false })], workflows: wf, timezoneByWorkflow: tz, runs: [] })).toHaveLength(0);
    expect(findMissedSlots({ now: NOW, slots: [slot()], workflows: [{ id: "wf1", active: false }], timezoneByWorkflow: tz, runs: [] })).toHaveLength(0);
    expect(findMissedSlots({ now: NOW, slots: [slot({ day_of_week: 2 })], workflows: wf, timezoneByWorkflow: tz, runs: [] })).toHaveLength(0);
  });

  it("stops reporting after six hours so old history does not alert forever", () => {
    const out = findMissedSlots({ now: NOW, slots: [slot({ post_time: "06:00:00" })], workflows: wf, timezoneByWorkflow: tz, runs: [] });
    expect(out).toHaveLength(0);
  });

  it("uses the workflow time zone, not UTC", () => {
    // In UTC the clock reads 08:15, so a 13:00 slot has not happened yet.
    const utc = findMissedSlots({ now: NOW, slots: [slot()], workflows: wf, timezoneByWorkflow: new Map([["wf1", "UTC"]]), runs: [] });
    expect(utc).toHaveLength(0);
  });
});
