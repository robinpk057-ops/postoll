/**
 * Finds schedule slots that should have produced a run but did not.
 *
 * This is the failure we hit on 2026-12-05 13:00: an enabled slot passed its
 * time and the scheduler never created a run row (the workflow was silently
 * skipped by the plan limit), so nothing failed loudly. A due slot with no run
 * row is always worth an alert.
 */

export type SlotRow = {
  id: string;
  workflow_id: string;
  day_of_week: number;
  post_time: string;
  enabled: boolean | null;
};

export type WorkflowRow = {
  id: string;
  active: boolean | null;
};

export type RunKey = {
  schedule_slot_id: string | null;
  run_date: string | null;
};

export type MissedSlot = {
  slotId: string;
  workflowId: string;
  runDate: string;
  minutesLate: number;
};

/** Slot must be at least this late before we call it missed (scheduler window is 15 min, cron jitter up to ~1 min). */
export const MISSED_AFTER_MINUTES = 30;
/** Stop reporting after this long so old history does not alert forever. */
export const MISSED_UNTIL_MINUTES = 360;

const FALLBACK_TIMEZONE = "UTC";

function safeTimeZone(tz?: string | null): string {
  const candidate = (tz || "").trim();
  if (!candidate) return FALLBACK_TIMEZONE;
  const aliased = candidate === "Asia/Calcutta" ? "Asia/Kolkata" : candidate;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: aliased });
    return aliased;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function zonedParts(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const minute = Number(get("minute"));
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return {
    dayOfWeek: WEEKDAY[get("weekday")] ?? now.getUTCDay(),
    minutesOfDay: (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(minute) ? minute : 0),
    date,
  };
}

function timeToMinutes(time: string): number {
  const [h, m] = String(time || "").split(":");
  const hours = Number(h);
  const minutes = Number(m);
  return (Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(minutes) ? minutes : 0);
}

export function findMissedSlots(params: {
  now: Date;
  slots: SlotRow[];
  workflows: WorkflowRow[];
  timezoneByWorkflow: Map<string, string | null | undefined>;
  runs: RunKey[];
}): MissedSlot[] {
  const { now, slots, workflows, timezoneByWorkflow, runs } = params;
  const activeWorkflows = new Set(workflows.filter((w) => w.active === true).map((w) => w.id));
  const hasRun = new Set(
    runs
      .filter((r) => r.schedule_slot_id && r.run_date)
      .map((r) => `${r.schedule_slot_id}|${String(r.run_date).slice(0, 10)}`)
  );

  const missed: MissedSlot[] = [];
  for (const slot of slots) {
    if (slot.enabled !== true) continue;
    if (!activeWorkflows.has(slot.workflow_id)) continue;

    const tz = safeTimeZone(timezoneByWorkflow.get(slot.workflow_id));
    const zoned = zonedParts(now, tz);
    if (slot.day_of_week !== zoned.dayOfWeek) continue;

    const minutesLate = zoned.minutesOfDay - timeToMinutes(slot.post_time);
    if (minutesLate < MISSED_AFTER_MINUTES || minutesLate > MISSED_UNTIL_MINUTES) continue;
    if (hasRun.has(`${slot.id}|${zoned.date}`)) continue;

    missed.push({ slotId: slot.id, workflowId: slot.workflow_id, runDate: zoned.date, minutesLate });
  }
  return missed;
}
