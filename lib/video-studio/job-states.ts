/**
 * Job states and the post-time schedule (Phase 1, step 4). Pure logic that
 * mirrors the video_jobs table, so the worker and the tests agree on what is
 * allowed and when each deadline falls.
 */

export type JobStatus = "queued" | "generating" | "qc" | "rendering" | "ready" | "failed" | "cancelled";
export type ShotStatus = "pending" | "generating" | "done" | "failed" | "skipped";

const NEXT: Record<JobStatus, readonly JobStatus[]> = {
  queued: ["generating", "cancelled", "failed"],
  generating: ["qc", "failed", "cancelled"],
  // qc can send failed shots back to generating (rework) before rendering.
  qc: ["rendering", "generating", "failed", "cancelled"],
  rendering: ["ready", "qc", "failed", "cancelled"],
  ready: [],
  failed: [],
  cancelled: [],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return NEXT[from].includes(to);
}

export function isTerminal(s: JobStatus): boolean {
  return NEXT[s].length === 0;
}

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

export interface JobSchedule {
  startAt: Date;
  qcDeadlineAt: Date;
  deadlineAt: Date;
  finalCheckAt: Date;
}

/**
 * Normal videos start 6 h before the post, must pass QC by -4 h, and must be
 * ready by -2 h or the fallback version is used. Review-mode videos (a user's
 * first few) start 24 h early so the user can approve before the post time.
 */
export function computeSchedule(scheduledFor: Date, opts: { reviewMode?: boolean } = {}): JobSchedule {
  const t = scheduledFor.getTime();
  const lead = opts.reviewMode ? 24 * HOUR : 6 * HOUR;
  return {
    startAt: new Date(t - lead),
    qcDeadlineAt: new Date(t - (opts.reviewMode ? 22 * HOUR : 4 * HOUR)),
    deadlineAt: new Date(t - (opts.reviewMode ? 20 * HOUR : 2 * HOUR)),
    finalCheckAt: new Date(t - 30 * MIN),
  };
}

export type DeadlineAction = "continue" | "stop_rework_use_best" | "use_fallback";

/** What the worker should do about time right now. */
export function deadlineAction(schedule: JobSchedule, now: Date, status: JobStatus): DeadlineAction {
  if (isTerminal(status)) return "continue";
  const t = now.getTime();
  if (t >= schedule.deadlineAt.getTime()) return "use_fallback";
  if (t >= schedule.qcDeadlineAt.getTime() && status !== "rendering") return "stop_rework_use_best";
  return "continue";
}
