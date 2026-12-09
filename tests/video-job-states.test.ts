import { describe, expect, it } from "vitest";
import { canTransition, computeSchedule, deadlineAction, isTerminal } from "../lib/video-studio/job-states";

describe("job states", () => {
  it("allows the normal path and rework, and no way out of terminal states", () => {
    expect(canTransition("queued", "generating")).toBe(true);
    expect(canTransition("generating", "qc")).toBe(true);
    expect(canTransition("qc", "generating")).toBe(true);
    expect(canTransition("qc", "rendering")).toBe(true);
    expect(canTransition("rendering", "ready")).toBe(true);
    expect(canTransition("queued", "ready")).toBe(false);
    expect(canTransition("ready", "generating")).toBe(false);
    expect(isTerminal("failed")).toBe(true);
    expect(isTerminal("qc")).toBe(false);
  });
});

describe("schedule", () => {
  const post = new Date("2026-12-10T18:00:00Z");
  it("starts 6 h before and sets the QC and hard deadlines", () => {
    const s = computeSchedule(post);
    expect(s.startAt.toISOString()).toBe("2026-12-10T12:00:00.000Z");
    expect(s.qcDeadlineAt.toISOString()).toBe("2026-12-10T14:00:00.000Z");
    expect(s.deadlineAt.toISOString()).toBe("2026-12-10T16:00:00.000Z");
    expect(s.finalCheckAt.toISOString()).toBe("2026-12-10T17:30:00.000Z");
  });
  it("starts review-mode videos 24 h early", () => {
    expect(computeSchedule(post, { reviewMode: true }).startAt.toISOString()).toBe("2026-12-09T18:00:00.000Z");
  });
  it("tells the worker what to do as deadlines pass", () => {
    const s = computeSchedule(post);
    expect(deadlineAction(s, new Date("2026-12-10T13:00:00Z"), "generating")).toBe("continue");
    expect(deadlineAction(s, new Date("2026-12-10T14:30:00Z"), "generating")).toBe("stop_rework_use_best");
    expect(deadlineAction(s, new Date("2026-12-10T14:30:00Z"), "rendering")).toBe("continue");
    expect(deadlineAction(s, new Date("2026-12-10T16:05:00Z"), "rendering")).toBe("use_fallback");
    expect(deadlineAction(s, new Date("2026-12-10T17:00:00Z"), "ready")).toBe("continue");
  });
});
