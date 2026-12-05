export interface TargetAccountRef {
  platform: string;
  account_id?: string | null;
}

export interface AccountRecord {
  id: string;
  platform: string;
  handle?: string | null;
}

export interface ZonedSlotParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekdayShort: string;
}

export function getZonedDateParts(instant: Date, timeZone: string): ZonedSlotParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  });

  const parts = formatter.formatToParts(instant);
  const getVal = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const rawHour = Number(getVal("hour"));
  const hour = rawHour === 24 ? 0 : rawHour;

  return {
    year: Number(getVal("year")),
    month: Number(getVal("month")),
    day: Number(getVal("day")),
    hour,
    minute: Number(getVal("minute")),
    weekdayShort: getVal("weekday"),
  };
}

/**
 * Converts a wall-clock local date + HH:mm in an IANA timezone to a UTC Date.
 * Handles spring-forward gaps by advancing past the gap end, and fall-back overlaps
 * by choosing the first occurrence.
 */
export function zonedLocalTimeToUtc(params: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  timeZone: string;
}): Date {
  const targetLocalMinutes =
    ((params.year * 12 + (params.month - 1)) * 31 + (params.day - 1)) * 1440 +
    params.hour * 60 +
    params.minute;

  // Search candidate UTC instants across a 36-hour window around nominal UTC
  const nominalUtcMs = Date.UTC(params.year, params.month - 1, params.day, params.hour, params.minute, 0);
  const startMs = nominalUtcMs - 18 * 60 * 60 * 1000;
  const endMs = nominalUtcMs + 18 * 60 * 60 * 1000;

  let bestMs: number | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (let ms = startMs; ms <= endMs; ms += 60 * 1000) {
    const p = getZonedDateParts(new Date(ms), params.timeZone);
    const localMinutes =
      ((p.year * 12 + (p.month - 1)) * 31 + (p.day - 1)) * 1440 +
      p.hour * 60 +
      p.minute;

    if (localMinutes === targetLocalMinutes) {
      return new Date(ms);
    }

    const diff = Math.abs(localMinutes - targetLocalMinutes);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestMs = ms;
    }
  }

  return new Date(bestMs ?? nominalUtcMs);
}

export function isSlotDueInTimezone(params: {
  now: Date;
  timeZone: string;
  slotHour: number;
  slotMinute: number;
  windowMinutes?: number;
}): boolean {
  const windowMin = params.windowMinutes ?? 15;
  const nowParts = getZonedDateParts(params.now, params.timeZone);
  const scheduledUtc = zonedLocalTimeToUtc({
    year: nowParts.year,
    month: nowParts.month,
    day: nowParts.day,
    hour: params.slotHour,
    minute: params.slotMinute,
    timeZone: params.timeZone,
  });

  const deltaMs = params.now.getTime() - scheduledUtc.getTime();
  return deltaMs >= 0 && deltaMs < windowMin * 60 * 1000;
}

export function selectExplicitAccounts(
  availableAccounts: AccountRecord[],
  targets: TargetAccountRef[]
): { selected: AccountRecord[]; missing: TargetAccountRef[] } {
  const selected: AccountRecord[] = [];
  const missing: TargetAccountRef[] = [];

  for (const target of targets) {
    const cleanId = typeof target.account_id === "string" ? target.account_id.trim() : "";
    const cleanPlatform = (target.platform || "").trim().toLowerCase();
    if (!cleanId) {
      missing.push(target);
      continue;
    }
    const found = availableAccounts.find(
      (acc) => acc.id === cleanId && acc.platform.trim().toLowerCase() === cleanPlatform
    );
    if (found) {
      selected.push(found);
    } else {
      missing.push(target);
    }
  }

  return { selected, missing };
}

export interface PublicationInsertPayload {
  user_id: string;
  account_id: string | null;
  platform: string;
  content_id: string | null;
  calendar_post_id: string | null;
  schedule_run_id: string | null;
  external_post_id: string | null;
  permalink: string | null;
  status: "published";
  published_at: string;
  metadata: Record<string, unknown>;
}

export async function recordPublicationWithRetry(params: {
  insertFn: (row: PublicationInsertPayload) => Promise<{ error: unknown }>;
  onFinalFailure?: (info: {
    platformPostId: string | null;
    error: unknown;
  }) => Promise<void>;
  userId: string;
  accountId: string | null;
  platform: string;
  contentId?: string | null;
  calendarPostId?: string | null;
  scheduleRunId?: string | null;
  platformPostId?: string | null;
  externalPostId?: string | null;
  permalink?: string | null;
  metadata?: Record<string, unknown>;
  maxAttempts?: number;
  baseDelayMs?: number;
}): Promise<{ ok: boolean; attempts: number; platformPostId: string | null; error?: unknown }> {
  const maxAttempts = params.maxAttempts ?? 3;
  const baseDelayMs = params.baseDelayMs ?? 10;

  const platformPostId =
    typeof params.platformPostId === "string" && params.platformPostId.trim()
      ? params.platformPostId.trim()
      : typeof params.externalPostId === "string" && params.externalPostId.trim()
      ? params.externalPostId.trim()
      : null;

  const row: PublicationInsertPayload = {
    user_id: params.userId,
    account_id: params.accountId ? params.accountId.trim() : null,
    platform: (params.platform || "").trim().toLowerCase(),
    content_id: params.contentId ?? null,
    calendar_post_id: params.calendarPostId ?? null,
    schedule_run_id: params.scheduleRunId ?? null,
    external_post_id: platformPostId,
    permalink: params.permalink ?? null,
    status: "published",
    published_at: new Date().toISOString(),
    metadata: {
      ...(params.metadata ?? {}),
      ...(platformPostId ? { platform_post_id: platformPostId } : {}),
    },
  };

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await params.insertFn(row);
    if (!res.error) {
      return { ok: true, attempts: attempt, platformPostId };
    }
    lastError = res.error;
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, baseDelayMs * attempt));
    }
  }

  if (params.onFinalFailure) {
    await params.onFinalFailure({ platformPostId, error: lastError });
  }

  return { ok: false, attempts: maxAttempts, platformPostId, error: lastError };
}

export type StaleRecoveryAction =
  | "mark_published"
  | "mark_needs_review"
  | "requeue_or_fail";

export function decideStaleRowRecovery(params: {
  phase: "generating" | "publishing" | "running";
  hasPublicationRecord: boolean;
  platformPostId: string | null | undefined;
}): StaleRecoveryAction {
  const hasPostId =
    typeof params.platformPostId === "string" && params.platformPostId.trim().length > 0;

  if (params.phase === "generating") {
    return "requeue_or_fail";
  }

  if (params.hasPublicationRecord || hasPostId) {
    return "mark_published";
  }

  return "mark_needs_review";
}
export interface PlanGateInput {
  planStatus?: string | null;
  pastDueSinceIso?: string | null;
  now?: Date;
  graceDays?: number;
}

export interface PlanGateResult {
  allowed: boolean;
  reason?: "plan_inactive";
  detail?: string;
}

export function evaluatePlanStatusGate(input: PlanGateInput): PlanGateResult {
  const normalized = (input.planStatus || "").trim().toLowerCase();
  if (normalized === "active" || normalized === "trialing") {
    return { allowed: true };
  }

  if (normalized === "past_due") {
    const graceDays = input.graceDays ?? 5;
    const nowMs = (input.now ?? new Date()).getTime();
    if (!input.pastDueSinceIso) {
      return {
        allowed: false,
        reason: "plan_inactive",
        detail: "Plan status is past_due without a valid grace start timestamp.",
      };
    }
    const sinceMs = Date.parse(input.pastDueSinceIso);
    if (Number.isNaN(sinceMs)) {
      return {
        allowed: false,
        reason: "plan_inactive",
        detail: "Plan status past_due timestamp is invalid.",
      };
    }
    const elapsedDays = (nowMs - sinceMs) / (24 * 60 * 60 * 1000);
    if (elapsedDays <= graceDays) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: "plan_inactive",
      detail: `Plan past_due exceeded ${graceDays}-day grace window.`,
    };
  }

  return {
    allowed: false,
    reason: "plan_inactive",
    detail: `Plan status '${normalized || "none"}' is not active or trialing.`,
  };
}

export function isWorkflowRunnable(workflow: {
  active?: boolean | null;
  status?: string | null;
  deleted_at?: string | null;
} | null | undefined): { runnable: boolean; reason?: "paused" | "deleted" } {
  if (!workflow) {
    return { runnable: false, reason: "deleted" };
  }
  if (workflow.deleted_at) {
    return { runnable: false, reason: "deleted" };
  }
  const st = (workflow.status || "").trim().toLowerCase();
  if (workflow.active === false || st === "paused" || st === "deleted" || st === "archived") {
    return { runnable: false, reason: "paused" };
  }
  return { runnable: true };
}

export function evaluateUpfrontCreditsForVideo(params: {
  availableCredits: number;
  requiredCredits: number;
}): { ok: boolean; reason?: "insufficient_credits"; shortfall?: number } {
  const avail = Number.isFinite(params.availableCredits) ? params.availableCredits : 0;
  const req = Math.max(0, Number.isFinite(params.requiredCredits) ? params.requiredCredits : 0);
  if (avail >= req) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: "insufficient_credits",
    shortfall: req - avail,
  };
}
export interface ContentApprovalGateInput {
  status?: string | null;
  approvalStatus?: string | null;
  autoApprove?: boolean | null;
}

export function isContentReadyAndApproved(input: ContentApprovalGateInput): {
  eligible: boolean;
  reason?: "not_ready" | "awaiting_approval";
} {
  const st = (input.status || "").trim().toLowerCase();
  if (st !== "ready") {
    return { eligible: false, reason: "not_ready" };
  }

  if (input.autoApprove === true) {
    return { eligible: true };
  }

  const appr = (input.approvalStatus || "").trim().toLowerCase();
  if (appr === "approved" || appr === "auto_approved") {
    return { eligible: true };
  }

  return { eligible: false, reason: "awaiting_approval" };
}

export interface EvergreenCandidate {
  id: string;
  is_evergreen?: boolean | null;
  evergreen_enabled?: boolean | null;
  status?: string | null;
  created_at?: string | null;
}

export function selectEvergreenReuseItem<T extends EvergreenCandidate>(params: {
  workflowEvergreenEnabled: boolean;
  candidates: T[];
}): T | null {
  if (!params.workflowEvergreenEnabled) {
    return null;
  }

  const eligible = params.candidates.filter(
    (item) =>
      (item.is_evergreen === true || item.evergreen_enabled === true) &&
      (item.status || "").trim().toLowerCase() !== "archived"
  );

  if (eligible.length === 0) {
    return null;
  }

  eligible.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  return eligible[0] ?? null;
}

export function shouldFastTrackRetryFailedJob(params: {
  jobStatus?: string | null;
  minutesUntilPost: number;
  fastTrackWindowMinutes?: number;
}): boolean {
  const windowMin = params.fastTrackWindowMinutes ?? 90;
  return (params.jobStatus || "").trim().toLowerCase() === "failed" && params.minutesUntilPost <= windowMin;
}
export function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function isCalendarPostDueWithFullDateRollover(params: {
  scheduledDate: string;
  scheduledMinutesOfDay: number;
  localDate: string;
  localMinutesOfDay: number;
  windowMinutes?: number;
}): boolean {
  const windowMin = params.windowMinutes ?? 15;
  if (params.scheduledDate === params.localDate) {
    const diff = params.localMinutesOfDay - params.scheduledMinutesOfDay;
    return diff >= 0 && diff < windowMin;
  }

  const yesterdayLocalDate = addDaysToIsoDate(params.localDate, -1);
  if (params.scheduledDate === yesterdayLocalDate) {
    const crossesMidnight = params.localMinutesOfDay < windowMin && params.scheduledMinutesOfDay > params.localMinutesOfDay;
    if (!crossesMidnight) return false;
    const elapsedAcrossMidnight = (24 * 60 - params.scheduledMinutesOfDay) + params.localMinutesOfDay;
    return elapsedAcrossMidnight >= 0 && elapsedAcrossMidnight < windowMin;
  }

  return false;
}
export function isNonBase64MediaUrl(url: string | null | undefined): url is string {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^data:/i.test(trimmed) || /^base64,/i.test(trimmed) || trimmed.includes(";base64,")) {
    return false;
  }
  return /^https?:\/\//i.test(trimmed);
}

export async function verifyStoredObjectExists(params: {
  listObjects: (prefix: string) => Promise<{
    data: Array<{ name: string }> | null;
    error: unknown;
  }>;
  folderPrefix: string;
  objectName: string;
}): Promise<boolean> {
  const res = await params.listObjects(params.folderPrefix);
  if (res.error || !Array.isArray(res.data)) {
    return false;
  }
  return res.data.some((item) => item.name === params.objectName);
}
export interface StaleRunningRecoveryInput {
  id: string;
  status?: string | null;
  lockedUntilIso?: string | null;
  platformPostId?: string | null;
  hasPublicationRecord: boolean;
  now?: Date;
}

export interface StaleRunningRecoveryDecision {
  stale: boolean;
  action: "none" | "mark_published" | "mark_needs_review";
  raiseIncident: boolean;
}

export function resolveStaleRunningRow(
  input: StaleRunningRecoveryInput
): StaleRunningRecoveryDecision {
  const st = (input.status || "").trim().toLowerCase();
  if (st !== "running" || !input.lockedUntilIso) {
    return { stale: false, action: "none", raiseIncident: false };
  }

  const lockedMs = Date.parse(input.lockedUntilIso);
  const nowMs = (input.now ?? new Date()).getTime();
  if (Number.isNaN(lockedMs) || lockedMs >= nowMs) {
    return { stale: false, action: "none", raiseIncident: false };
  }

  const alreadyPosted =
    Boolean(input.platformPostId && input.platformPostId.trim()) ||
    input.hasPublicationRecord;

  if (alreadyPosted) {
    return {
      stale: true,
      action: "mark_published",
      raiseIncident: false,
    };
  }

  return {
    stale: true,
    action: "mark_needs_review",
    raiseIncident: true,
  };
}
export interface TargetExecutionRecord {
  platform: string;
  accountId: string | null;
  ok: boolean;
  attempts: number;
  error?: string;
}

export function partitionTargetOutcomes(records: TargetExecutionRecord[]): {
  succeeded: TargetExecutionRecord[];
  failed: TargetExecutionRecord[];
  anySucceeded: boolean;
  allSucceeded: boolean;
} {
  const succeeded = records.filter((r) => r.ok);
  const failed = records.filter((r) => !r.ok);
  return {
    succeeded,
    failed,
    anySucceeded: succeeded.length > 0,
    allSucceeded: records.length > 0 && failed.length === 0,
  };
}
export function shouldRetryPublishAttempt(params: {
  attempt: number;
  maxAttempts: number;
  errorMessage: string;
  isAuthError: boolean;
}): boolean {
  if (params.attempt >= params.maxAttempts) {
    return false;
  }
  if (params.isAuthError) {
    return false;
  }
  const msg = (params.errorMessage || "").toLowerCase();
  if (
    msg.includes("duplicate") ||
    msg.includes("already published") ||
    msg.includes("23505")
  ) {
    return false;
  }
  return true;
}

export function isDuplicatePublicationError(err: {
  code?: string | null;
  message?: string | null;
} | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "23505") return true;
  const msg = (err.message || "").toLowerCase();
  return msg.includes("duplicate key") || msg.includes("unique constraint");
}
export function canRetryScheduleRun(params: {
  attemptCount: number;
  maxAttempts?: number;
  nextRetryAtIso?: string | null;
  now?: Date;
  platformPostId?: string | null;
  hasPublicationRecord?: boolean;
}): boolean {
  const maxAttempts = params.maxAttempts ?? 3;
  if (params.platformPostId && params.platformPostId.trim().length > 0) return false;
  if (params.hasPublicationRecord) return false;
  if (params.attemptCount >= maxAttempts) return false;
  if (!params.nextRetryAtIso) return false;
  const retryMs = Date.parse(params.nextRetryAtIso);
  if (Number.isNaN(retryMs)) return false;
  return (params.now ?? new Date()).getTime() >= retryMs;
}