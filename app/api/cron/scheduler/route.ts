// Auth type: (b) cron secret via verifyCronSecret
import { buildPlatformResults, platformLabel, PublishBatchError, type PlatformResult } from "@/lib/scheduler/platformResults";
import { notifyUser } from "@/lib/notifications/notify";
import { verifyCronSecret } from "@/lib/security/cron";
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";
import { isCalendarPostDueWithFullDateRollover, isDuplicatePublicationError, partitionTargetOutcomes, selectEvergreenReuseItem, shouldRetryPublishAttempt } from "@/lib/scheduler/reliability";
import { NextResponse, after } from "next/server";
import {
  createClient as createSupabaseClient,
  SupabaseClient,
} from "@supabase/supabase-js";
import { getPlanConfig } from "@/lib/plans";
import { claimSlotRun } from "@/lib/scheduler/claimRun";
import { extractExternalPostId } from "@/lib/scheduler/postResult";
import { isReauthErrorMessage } from "@/lib/scheduler/authErrors";
import { generateScheduledCaption } from "@/lib/ai/generateScheduledCaption";
import { composeCaption } from "@/lib/content/autoCaption";

import {
  publishInstagramPost,
  PublishPostError,
} from "@/lib/instagram/publishPost";

import {
  publishFacebookPost,
  PublishFacebookError,
} from "@/lib/facebook/publishPost";

import {
  publishYouTubeVideo,
  PublishYouTubeError,
} from "@/lib/youtube/publishPost";

import {
  publishTikTokVideo,
  PublishTikTokError,
} from "@/lib/tiktok/publishPost";

import {
  publishLinkedInPost,
  PublishLinkedInError,
} from "@/lib/linkedin/publishPost";

export const maxDuration = 120;

const WINDOW_MINUTES = 15;
const WORKFLOW_STAGGER_MINUTES = 0;
const MAX_PUBLISH_ATTEMPTS = 2;
const MAX_CONCURRENT_ACCOUNT_LOOPS = 6;
const EXCLUDED_CALENDAR_PLATFORMS = new Set(["x", "twitter"]);
const DEFAULT_TIMEZONE = "UTC";
const MINUTES_PER_DAY = 24 * 60;

/*
- ================================================================
- TIME HELPERS (timezone-aware, DST-safe, midnight-safe)
- ================================================================
 */

const WEEKDAY_TO_NUMBER: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function normalizeTimeZone(timeZone?: string | null): string {
  const candidate = (timeZone || "").trim();
  if (!candidate) return DEFAULT_TIMEZONE;

  const normalizedAlias =
    candidate === "Asia/Calcutta" ? "Asia/Kolkata" : candidate;

  try {
    Intl.DateTimeFormat("en-US", { timeZone: normalizedAlias });
    return normalizedAlias;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function getZonedDayOfWeek(date: Date, timeZone: string): number {
  const safeTz = normalizeTimeZone(timeZone);
  try {
    const weekday = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      weekday: "short",
    }).format(date);
    return WEEKDAY_TO_NUMBER[weekday] ?? date.getUTCDay();
  } catch {
    return date.getUTCDay();
  }
}

function getZonedTimeMinutes(date: Date, timeZone: string): number {
  const safeTz = normalizeTimeZone(timeZone);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);

    const hourPart = parts.find((part) => part.type === "hour")?.value;
    const minutePart = parts.find((part) => part.type === "minute")?.value;

    let hour = Number(hourPart);
    const minute = Number(minutePart);
    if (hour === 24) hour = 0;

    return (
      (Number.isFinite(hour) ? hour : 0) * 60 +
      (Number.isFinite(minute) ? minute : 0)
    );
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

function getZonedDateString(date: Date, timeZone: string): string {
  const safeTz = normalizeTimeZone(timeZone);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function timeStringToMinutes(time: string): number {
  const [hoursRaw, minutesRaw] = String(time || "").split(":");
  const hours = Number(hoursRaw);
  const minutes = Number(minutesRaw);
  return (
    (Number.isFinite(hours) ? hours : 0) * 60 +
    (Number.isFinite(minutes) ? minutes : 0)
  );
}

function isWallClockSlotDue(params: {
  slotDayOfWeek: number;
  slotMinutesOfDay: number;
  currentDayOfWeek: number;
  currentMinutesOfDay: number;
  windowMinutes: number;
}): boolean {
  const {
    slotDayOfWeek,
    slotMinutesOfDay,
    currentDayOfWeek,
    currentMinutesOfDay,
    windowMinutes,
  } = params;

  const rawDiff = currentMinutesOfDay - slotMinutesOfDay;
  const wrappedFromPreviousDay =
    rawDiff < 0 && rawDiff + MINUTES_PER_DAY < windowMinutes;
  const minutesSinceSlot =
    rawDiff >= 0 ? rawDiff : rawDiff + MINUTES_PER_DAY;

  if (minutesSinceSlot < 0 || minutesSinceSlot >= windowMinutes) {
    return false;
  }

  const expectedDayOfWeek = wrappedFromPreviousDay
    ? (currentDayOfWeek + 6) % 7
    : currentDayOfWeek;

  return slotDayOfWeek === expectedDayOfWeek;
}

/*
- ================================================================
- DURATION / EXPIRY CHECK
- ================================================================
 */

const DURATION_MONTHS: Record<string, number> = {
  "1_month": 1,
  "3_months": 3,
  "6_months": 6,
  "12_months": 12,
};

function isWorkflowExpired(
  createdAt: string,
  settings:
    | {
        duration_type: string | null;
        start_date: string | null;
        end_date: string | null;
      }
    | undefined,
  todayDateString: string
): boolean {
  if (!settings?.duration_type) {
    return false;
  }

  const { duration_type, start_date, end_date } = settings;
  if (duration_type === "unlimited") {
    return false;
  }

  if (end_date) {
    return todayDateString > end_date;
  }

  if (duration_type === "custom") {
    return false;
  }

  const months = DURATION_MONTHS[duration_type];
  if (!months) {
    return false;
  }

  const startIso = start_date ? `${start_date}T00:00:00.000Z` : createdAt;
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) {
    return false;
  }

  const expiry = new Date(start);
  expiry.setUTCMonth(expiry.getUTCMonth() + months);

  const today = new Date(`${todayDateString}T00:00:00.000Z`);
  return today.getTime() > expiry.getTime();
}

/*
- ================================================================
- PER-ACCOUNT ISOLATED EXECUTION HELPERS
- ================================================================
 */

type ScheduleFailureReason =
  | "account_missing"
  | "account_disconnected"
  | "publish_error"
  | "partial_failure";

type ScheduleRunInsert = {
  schedule_slot_id: string;
  workflow_id: string;
  run_date: string;
  status: "success" | "failed" | "retrying" | "running" | "queued" | "skipped" | "missed";
  content_id: string | null;
  error_message: string | null;
  failure_reason?: ScheduleFailureReason | null;
  attempt_count?: number;
  next_retry_at?: string | null;
  locked_until?: string | null;
  platform?: string | null;
  account_id?: string | null;
  user_id?: string | null;
  platform_post_id?: string | null;
  platform_results?: PlatformResult[] | null;
};

function classifyAccountFailureReason(params: {
  accountId: string | null;
  errorMessage: string;
}): ScheduleFailureReason {
  if (!params.accountId || !params.accountId.trim()) {
    return "account_missing";
  }
  const msg = (params.errorMessage || "").toLowerCase();
  if (
    msg.includes("not found") ||
    msg.includes("missing") ||
    msg.includes("no connected") ||
    msg.includes("explicit accountid")
  ) {
    return "account_missing";
  }
  if (
    isAuthReconnectError(msg) ||
    msg.includes("disconnected") ||
    msg.includes("reconnect")
  ) {
    return "account_disconnected";
  }
  return "publish_error";
}

type ScheduleSlot = {
  id: string;
  workflow_id: string;
  day_of_week: number;
  slot_number: number;
  post_time: string;
  content_type: string;
  enabled: boolean;
  pending_post_time?: string | null;
  effective_from_date?: string | null;
};

type WorkflowSettingsRow = {
  workflow_id: string;
  duration_type: string | null;
  start_date: string | null;
  end_date: string | null;
  timezone: string | null;
};

type DueSlot = {
  slot: ScheduleSlot;
  workflowId: string;
  userId: string;
  timezone: string;
  runDate: string;
};

type PublishTarget = {
  platform: string;
  account_id: string | null;
};

type TargetOutcome = {
  platform: string;
  accountId: string | null;
  ok: boolean;
  attempts: number;
  error?: string;
  externalPostId?: string | null;
};

async function runWithConcurrencyLimit<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const limit = Math.max(1, concurrency);
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let nextIndex = 0;

  async function runner() {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      try {
        const value = await worker(items[current], current);
        results[current] = { status: "fulfilled", value };
      } catch (reason) {
        results[current] = { status: "rejected", reason };
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => runner()
  );
  await Promise.all(workers);
  return results;
}

function getErrorMessage(err: unknown): string {
  if (
    err instanceof PublishFacebookError ||
    err instanceof PublishPostError ||
    err instanceof PublishYouTubeError ||
    err instanceof PublishTikTokError ||
    err instanceof PublishLinkedInError ||
    err instanceof Error
  ) {
    return err.message;
  }
  return "Publish failed";
}

/**
 * Independent execution loop for a single social account/platform target.
 * Errors, retries, and reconnect flags are strictly scoped to this account
 * and never throw out to affect sibling accounts.
 */
async function runIsolatedAccountLoop(params: {
  supabaseAdmin: SupabaseClient;
  userId: string;
  contentId: string;
  workflowId: string | null;
  target: PublishTarget;
}): Promise<TargetOutcome> {
  const { supabaseAdmin, userId, contentId, workflowId, target } = params;
  const platform = (target.platform || "").trim().toLowerCase();
  const accountId = target.account_id ?? null;
  let lastError = "Publish failed";
  let publishResult: unknown = null;

  for (let attempt = 1; attempt <= MAX_PUBLISH_ATTEMPTS; attempt++) {
    try {
      if (!accountId) {
        throw new Error("Missing explicit accountId for platform " + platform + " on content " + contentId);
      }
        const explicitAccountId = accountId;
              if (platform === "facebook") {
        publishResult = await publishFacebookPost(userId, contentId, explicitAccountId);
      } else if (platform === "instagram") {
        publishResult = await publishInstagramPost(userId, contentId, explicitAccountId);
      } else if (platform === "youtube") {
        publishResult = await publishYouTubeVideo(userId, contentId, workflowId ?? null, explicitAccountId);
      } else if (platform === "tiktok") {
        publishResult = await publishTikTokVideo(userId, contentId, explicitAccountId);
      } else if (platform === "linkedin") {
        publishResult = await publishLinkedInPost(userId, contentId, explicitAccountId);
      } else {
        throw new Error(`Unsupported platform: ${platform}`);
      }

      return {
        platform,
        accountId,
        ok: true,
        attempts: attempt,
        externalPostId: extractExternalPostId(platform, publishResult),
      };
    } catch (err) {
      lastError = getErrorMessage(err);
      console.error(
        `[publish] ${platform} attempt ${attempt}/${MAX_PUBLISH_ATTEMPTS} failed for content ${contentId}: ${lastError}`
      );
      await flagAccountReconnectNeeded(
        supabaseAdmin,
        userId,
        platform,
        accountId,
        lastError
      );

      if (shouldRetryPublishAttempt({ attempt, maxAttempts: MAX_PUBLISH_ATTEMPTS, errorMessage: lastError, isAuthError: isAuthReconnectError(lastError) })) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
  }

  return {
    platform,
    accountId,
    ok: false,
    attempts: MAX_PUBLISH_ATTEMPTS,
    error: lastError,
  };
}

async function publishAcrossTargetsIsolated(params: {
  supabaseAdmin: SupabaseClient;
  userId: string;
  contentId: string;
  workflowId: string | null;
  targets: PublishTarget[];
}): Promise<{
  outcomes: TargetOutcome[];
  succeededCount: number;
  failedCount: number;
  errors: string[];
}> {
  const settled = await runWithConcurrencyLimit(
    params.targets,
    MAX_CONCURRENT_ACCOUNT_LOOPS,
    (target) =>
      runIsolatedAccountLoop({
        supabaseAdmin: params.supabaseAdmin,
        userId: params.userId,
        contentId: params.contentId,
        workflowId: params.workflowId,
        target,
      })
  );

  const outcomes: TargetOutcome[] = settled.map((item, idx) => {
    if (item.status === "fulfilled") {
      return item.value;
    }
    const fallbackPlatform = (
      params.targets[idx]?.platform || "unknown"
    ).toLowerCase();
    return {
      platform: fallbackPlatform,
      accountId: params.targets[idx]?.account_id ?? null,
      ok: false,
      attempts: MAX_PUBLISH_ATTEMPTS,
      error: getErrorMessage(item.reason),
    };
  });

  const partitionedOutcomes = partitionTargetOutcomes(outcomes);
  const succeededCount = partitionedOutcomes.succeeded.length;
  const failedOutcomes = partitionedOutcomes.failed;
  const errors = failedOutcomes.map(
    (o) =>
      `${o.platform}${o.accountId ? `[${o.accountId}]` : ""} (attempt ${o.attempts}): ${
        o.error || "Publish failed"
      }`
  );

  return {
    outcomes,
    succeededCount,
    failedCount: failedOutcomes.length,
    errors,
  };
}

/*
- ================================================================
- ROUTE
- ================================================================
 */

export async function POST(request: Request) {
  return handleScheduler(request);
}

export async function GET(request: Request) {
  return handleScheduler(request);
}

// cron-job.org waits at most 30s, but publishing to several platforms takes longer.
// Authenticate, answer 202 immediately, and finish the real work in the background
// (bounded by maxDuration). Use ?sync=1 to run in the foreground for manual testing.
async function handleScheduler(request: Request) {
  if (!(process.env.CRON_SECRET || "").trim()) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 500 }
    );
  }

  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let sync = false;
  try {
    sync = new URL(request.url).searchParams.get("sync") === "1";
  } catch {
    sync = false;
  }
  if (sync) {
    return runScheduler(request);
  }

  after(async () => {
    try {
      await runScheduler(request);
    } catch (error) {
      console.error("SCHEDULER_BACKGROUND_FAILED", error);
    }
  });

  return NextResponse.json({ accepted: true, mode: "background" }, { status: 202 });
}

async function runScheduler(request: Request) {
  if (!(process.env.CRON_SECRET || "").trim()) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 500 }
    );
  }

  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Server is missing required Supabase configuration." },
      { status: 500 }
    );
  }

  const supabaseAdmin = createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  await recoverStuckPublishingContent(supabaseAdmin);
  const now = new Date();
  await supabaseAdmin
    .from("watchdog_incidents")
    .upsert(
      {
        fingerprint: "scheduler:heartbeat",
        source: "scheduler",
        severity: "info",
        category: "publishing",
        title: "Scheduler Heartbeat",
        summary: `Scheduler executed at ${now.toISOString()}`,
        recommended_action: "None",
        status: "resolved",
        last_seen_at: now.toISOString(),
      },
      { onConflict: "fingerprint" }
    );

  const dueSlots: DueSlot[] = [];

  const overLimitSlots: Array<{ slotId: string; workflowId: string; userId: string; runDate: string; maxWorkflows: number }> = [];
  let slotResults: Array<{
    scheduleSlotId: string;
    workflowId: string;
    status: string;
    detail?: string;
    targets?: TargetOutcome[];
  }> = [];

  try {
    const { data: slots, error: slotsError } = await supabaseAdmin
      .from("workflow_schedule_slots")
      .select(
        "id, workflow_id, day_of_week, slot_number, post_time, content_type, enabled, pending_post_time, effective_from_date"
      )
      .eq("enabled", true);

    if (slotsError) {
      console.error("Scheduler slots lookup error:", slotsError);
      return NextResponse.json(
        { error: slotsError.message || "Unable to load schedule slots." },
        { status: 500 }
      );
    }

    const allSlots: ScheduleSlot[] = slots ?? [];

    if (allSlots.length > 0) {
      const workflowIds = Array.from(
        new Set(allSlots.map((slot) => slot.workflow_id))
      );

      const { data: workflows, error: workflowsError } = await supabaseAdmin
        .from("workflows")
        .select("id, user_id, active, status, created_at")
        .in("id", workflowIds)
        .order("created_at", { ascending: true });

      if (workflowsError) {
        console.error("Scheduler workflows lookup error:", workflowsError);
        return NextResponse.json(
          { error: workflowsError.message || "Unable to load workflows." },
          { status: 500 }
        );
      }

      const workflowList = workflows ?? [];
      const userIds = Array.from(new Set(workflowList.map((w) => w.user_id)));

      const { data: profiles } = await supabaseAdmin
        .from("profiles")
        .select("id, plan_tier")
        .in("id", userIds);

      const planByUserId = new Map<string, string | null>(
        (profiles ?? []).map((p) => [p.id, p.plan_tier ?? null])
      );

      const allowedWorkflowIds = new Set<string>();
      const workflowStaggerMinutes = new Map<string, number>();
      const workflowsByUser = new Map<string, typeof workflowList>();

      for (const wf of workflowList) {
        const list = workflowsByUser.get(wf.user_id) ?? [];
        list.push(wf);
        workflowsByUser.set(wf.user_id, list);
      }

      for (const [uid, uWorkflows] of workflowsByUser.entries()) {
        const plan = getPlanConfig(planByUserId.get(uid));
        let activeIndex = 0;

        for (const wf of uWorkflows) {
          if (wf.active !== true) {
            continue;
          }
          if (activeIndex < plan.maxWorkflows) {
            allowedWorkflowIds.add(wf.id);
            workflowStaggerMinutes.set(
              wf.id,
              activeIndex * WORKFLOW_STAGGER_MINUTES
            );
            activeIndex += 1;
          }
        }
      }

      const workflowMap = new Map(
        workflowList.map((workflow) => [workflow.id, workflow])
      );

      const { data: settingsRows, error: settingsError } = await supabaseAdmin
        .from("workflow_settings")
        .select("workflow_id, duration_type, start_date, end_date, timezone")
        .in("workflow_id", workflowIds);

      if (settingsError) {
        console.error("Scheduler settings lookup error:", settingsError);
      }

      const settingsMap = new Map<string, WorkflowSettingsRow>(
        (settingsRows ?? []).map((row) => [
          row.workflow_id,
          row as WorkflowSettingsRow,
        ])
      );

      for (const slot of allSlots) {
        if (slot.pending_post_time && slot.effective_from_date) {
          const wf = workflowMap.get(slot.workflow_id);
          if (wf) {
            const tz = normalizeTimeZone(
              settingsMap.get(slot.workflow_id)?.timezone
            );
            const localDate = getZonedDateString(now, tz);
            if (localDate >= slot.effective_from_date) {
              await supabaseAdmin
                .from("workflow_schedule_slots")
                .update({
                  post_time: slot.pending_post_time,
                  pending_post_time: null,
                  effective_from_date: null,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", slot.id);
              slot.post_time = slot.pending_post_time;
              slot.pending_post_time = null;
              slot.effective_from_date = null;
            }
          }
        }
      }

      for (const slot of allSlots) {
        const workflow = workflowMap.get(slot.workflow_id);
        if (!workflow || workflow.active !== true) {
          continue;
        }
        if (!allowedWorkflowIds.has(slot.workflow_id)) {
          // Active workflow beyond the plan's workflow limit: record a visible
          // skipped run when its slot comes due instead of silently ignoring it.
          const overTz = normalizeTimeZone(
            settingsMap.get(slot.workflow_id)?.timezone
          );
          const overDue = isWallClockSlotDue({
            slotDayOfWeek: slot.day_of_week,
            slotMinutesOfDay: timeStringToMinutes(slot.post_time),
            currentDayOfWeek: getZonedDayOfWeek(now, overTz),
            currentMinutesOfDay: getZonedTimeMinutes(now, overTz),
            windowMinutes: WINDOW_MINUTES,
          });
          if (overDue && slot.enabled !== false) {
            overLimitSlots.push({
              slotId: slot.id,
              workflowId: slot.workflow_id,
              userId: workflow.user_id,
              runDate: getZonedDateString(now, overTz),
              maxWorkflows: getPlanConfig(
                planByUserId.get(workflow.user_id)
              ).maxWorkflows,
            });
          }
          continue;
        }

        const timezone = normalizeTimeZone(
          settingsMap.get(slot.workflow_id)?.timezone
        );
        const zonedDow = getZonedDayOfWeek(now, timezone);
        const zonedMinutes = getZonedTimeMinutes(now, timezone);
        const staggerOffset = workflowStaggerMinutes.get(slot.workflow_id) ?? 0;
        const effectiveSlotMinutes =
          (timeStringToMinutes(slot.post_time) + staggerOffset) % MINUTES_PER_DAY;

        const isDue = isWallClockSlotDue({
          slotDayOfWeek: slot.day_of_week,
          slotMinutesOfDay: effectiveSlotMinutes,
          currentDayOfWeek: zonedDow,
          currentMinutesOfDay: zonedMinutes,
          windowMinutes: WINDOW_MINUTES,
        });

        if (!isDue) {
          continue;
        }

        dueSlots.push({
          slot,
          workflowId: slot.workflow_id,
          userId: workflow.user_id,
          timezone,
          runDate: getZonedDateString(now, timezone),
        });
      }
      // Run claiming is done per slot by claimSlotRun (insert-first).

      // The unique (slot, date) constraint makes this safe to repeat: a second
      // insert for the same slot and day is rejected and ignored.
      for (const over of overLimitSlots) {
        const { error: overErr } = await supabaseAdmin
          .from("workflow_schedule_runs")
          .insert({
            schedule_slot_id: over.slotId,
            workflow_id: over.workflowId,
            run_date: over.runDate,
            status: "skipped",
            content_id: null,
            error_message: `Not posted: your plan includes ${over.maxWorkflows} active ${over.maxWorkflows === 1 ? "workflow" : "workflows"} and this one is over the limit. Upgrade your plan or pause another workflow.`,
          });
        if (overErr && overErr.code !== "23505") {
          console.error("Failed to record over-limit skipped run:", overErr);
        }
        if (!overErr) {
          await notifyUser(supabaseAdmin, {
            userId: over.userId,
            kind: "plan_limit",
            severity: "warning",
            title: "A workflow was not posted",
            body: `Your plan includes ${over.maxWorkflows} active ${over.maxWorkflows === 1 ? "workflow" : "workflows"}, so another active workflow was skipped today. Pause one of them or upgrade your plan.`,
            actionUrl: "/upgrade",
            actionLabel: "See plans",
            dedupeKey: `plan_limit:${over.workflowId}:${over.runDate}`,
          });
        }
      }


      const settledSlots = await runWithConcurrencyLimit(
        dueSlots,
        MAX_CONCURRENT_ACCOUNT_LOOPS,
        async (due) => {
          const { slot, workflowId, userId, runDate } = due;
          const workflow = workflowMap.get(workflowId)!;
          const settings = settingsMap.get(workflowId);

          if (isWorkflowExpired(workflow.created_at, settings, runDate)) {
            await supabaseAdmin
              .from("workflows")
              .update({ active: false, status: "completed" })
              .eq("id", workflowId);

            await insertRun(supabaseAdmin, {
              schedule_slot_id: slot.id,
              workflow_id: workflowId,
              run_date: runDate,
              status: "skipped",
              content_id: null,
              error_message:
                "Workflow duration has ended; workflow deactivated.",
            });

            return {
              scheduleSlotId: slot.id,
              workflowId,
              status: "skipped",
              detail: "Workflow duration has ended.",
            };
          }



          const claimedRunId = await claimSlotRun(supabaseAdmin, slot.id, workflowId, runDate);
          if (!claimedRunId) {
            return {
              scheduleSlotId: slot.id,
              workflowId,
              status: "skipped",
              detail: "Slot already claimed or completed for today.",
            };
          }
          let queuedContent: {
            id: string;
            type: string;
            status: string;
          } | null = null;

          const { data: queuedRow, error: queuedContentError } =
            await supabaseAdmin
              .from("content")
              .select("id, type, status")
              .eq("workflow_id", workflowId)
              .eq("status", "queued")
              .not("image_url", "is", null)
              .order("created_at", { ascending: true })
              .limit(1)
              .maybeSingle();

          if (queuedContentError) {
            console.error(
              "Scheduler content lookup error:",
              queuedContentError
            );
            await insertRun(supabaseAdmin, {
              schedule_slot_id: slot.id,
              workflow_id: workflowId,
              run_date: runDate,
              status: "failed",
              content_id: null,
              error_message: queuedContentError.message,
            });

            return {
              scheduleSlotId: slot.id,
              workflowId,
              status: "failed",
              detail: queuedContentError.message,
            };
          }

          queuedContent = queuedRow;

          if (!queuedContent) {
            const { data: workflowMeta } = await supabaseAdmin
              .from("workflows")
              .select("id, source, mode")
              .eq("id", workflowId)
              .maybeSingle();

            const isUserUpload =
              workflowMeta?.source === "user_uploaded" ||
              workflowMeta?.mode === "user_uploaded";

            if (!isUserUpload) {
              try {
                const origin = new URL(request.url).origin;
                const genRes = await fetch(
                  `${origin}/api/ai-director/run-daily`,
                  {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${(process.env.CRON_SECRET || "").trim()}`,
                    },
                    body: JSON.stringify({ workflowId, runDate }),
                  }
                );

                const genJson = await genRes.json().catch(() => ({}));
                if (!genRes.ok) {
                  throw new Error(
                    genJson?.error ||
                      `Daily generation failed (${genRes.status})`
                  );
                }

                const { data: newlyQueued, error: requeueError } =
                  await supabaseAdmin
                    .from("content")
                    .select("id, type, status")
                    .eq("workflow_id", workflowId)
                    .eq("status", "queued")
                    .not("image_url", "is", null)
                    .order("created_at", { ascending: true })
                    .limit(1)
                    .maybeSingle();

                if (requeueError) {
                  throw new Error(requeueError.message);
                }

                queuedContent = newlyQueued;
              } catch (genErr) {
                const msg =
                  genErr instanceof Error
                    ? genErr.message
                    : "Daily generation failed.";
                await insertRun(supabaseAdmin, {
                  schedule_slot_id: slot.id,
                  workflow_id: workflowId,
                  run_date: runDate,
                  status: "failed",
                  content_id: null,
                  error_message: msg,
                });

                return {
                  scheduleSlotId: slot.id,
                  workflowId,
                  status: "failed",
                  detail: msg,
                };
              }

              if (!queuedContent) {
                await insertRun(supabaseAdmin, {
                  schedule_slot_id: slot.id,
                  workflow_id: workflowId,
                  run_date: runDate,
                  status: "skipped",
                  content_id: null,
                  error_message:
                    "No queued content available after daily generation.",
                });

                return {
                  scheduleSlotId: slot.id,
                  workflowId,
                  status: "skipped",
                  detail:
                    "No queued content available after daily generation.",
                };
              }
            }

            if (!queuedContent) {
              const { data: allContent, error: allContentError } =
                await supabaseAdmin
                  .from("content")
                  .select(
                    "id, type, title, caption, hashtags, image_url, platform, status, created_at"
                  )
                  .eq("workflow_id", workflowId)
                  .not("image_url", "is", null)
                  .order("created_at", { ascending: true });

                            if (allContentError || !allContent || allContent.length === 0) {
                const wfAutoApprove = Boolean((workflow as { auto_approve?: boolean | null } | undefined)?.auto_approve);
                const wfEvergreen = Boolean((workflow as { evergreen_enabled?: boolean | null } | undefined)?.evergreen_enabled);
                const evergreenPick = selectEvergreenReuseItem({
                  workflowEvergreenEnabled: wfEvergreen,
                  candidates: [],
                });

                if (!evergreenPick) {
                  await insertRun(supabaseAdmin, {
                    schedule_slot_id: slot.id,
                    workflow_id: workflowId,
                    run_date: runDate,
                    status: "missed",
                    content_id: null,
                    error_message:
                      "No ready/approved content available at post time (run marked missed; generation runs only via pre-generate).",
                  });

                  await reportProjectIncident({
                    fingerprint: `scheduler-missed-no-ready:${workflowId}:${runDate}`,
                    source: "watchdog_probe",
                    severity: "warning",
                    category: "publishing",
                    title: "Scheduled Run Missed (No Ready Content)",
                    summary: `No ready/approved content for slot ${slot.id} on ${runDate}; run marked missed without inline generation.`,
                    recommendedAction: "Ensure pre-generate runs ahead of schedule and approve pending content.",
                    affectedRouteOrFeature: "/api/cron/scheduler",
                    affectedUserId: userId,
                  }).catch(() => {});

                  return {
                    scheduleSlotId: slot.id,
                    workflowId,
                    status: "missed",
                    detail: "No ready/approved content available; marked missed.",
                  };
                }
                void wfAutoApprove;
              }

              type MediaTemplate = {
                type: string;
                title: string | null;
                caption: string | null;
                hashtags: string[] | null;
                image_url: string;
                platform: string | null;
              };

              const library: MediaTemplate[] = [];
              const seenUrls = new Set<string>();

              for (const row of (allContent ?? [])) {
                if (!row.image_url || seenUrls.has(row.image_url)) continue;
                seenUrls.add(row.image_url);
                library.push({
                  type: row.type || "post",
                  title: row.title ?? null,
                  caption: row.caption ?? null,
                  hashtags: Array.isArray(row.hashtags) ? row.hashtags : [],
                  image_url: row.image_url,
                  platform: row.platform ?? "instagram",
                });
              }

              if (library.length === 0) {
                await insertRun(supabaseAdmin, {
                  schedule_slot_id: slot.id,
                  workflow_id: workflowId,
                  run_date: runDate,
                  status: "skipped",
                  content_id: null,
                  error_message: "No media library to rotate.",
                });

                return {
                  scheduleSlotId: slot.id,
                  workflowId,
                  status: "skipped",
                  detail: "No media library to rotate.",
                };
              }

              const published = (allContent ?? [])
                  .filter((row) => row.status === "published")
                .sort((a, b) =>
                  String(b.created_at).localeCompare(String(a.created_at))
                );

              const lastUrl = published[0]?.image_url ?? null;
              let nextIndex = 0;

              if (lastUrl) {
                const lastIndex = library.findIndex(
                  (item) => item.image_url === lastUrl
                );
                if (lastIndex >= 0) {
                  nextIndex = (lastIndex + 1) % library.length;
                }
              }

              const template = library[nextIndex];

              // "Write a fresh caption for every post": ask the AI for a new short
              // caption + 5 hashtags. Any problem falls back to the last caption,
              // so a caption issue can never stop a post from going out.
              let cloneTitle = template.title;
              let cloneCaption = template.caption;
              let cloneHashtags = template.hashtags || [];
              try {
                const { data: captionMeta, error: captionMetaError } = await supabaseAdmin
                  .from("workflows")
                  .select("auto_caption, content_idea, fixed_caption_line")
                  .eq("id", workflowId)
                  .maybeSingle();
                if (captionMetaError) {
                  console.error("[auto-caption] settings lookup failed:", captionMetaError.message);
                }
                const idea = String(captionMeta?.content_idea ?? "").trim();
                if (captionMeta?.auto_caption && idea) {
                  const recentCaptions = (allContent ?? [])
                    .map((row) => String(row.caption ?? "").trim())
                    .filter(Boolean)
                    .slice(-5);
                  const fresh = await generateScheduledCaption({
                    idea,
                    previousCaptions: recentCaptions,
                  });
                  if (fresh) {
                    cloneCaption = composeCaption(captionMeta.fixed_caption_line, fresh.caption);
                    cloneTitle = fresh.caption.slice(0, 90);
                    cloneHashtags = fresh.hashtags.map((tag) => `#${tag}`);
                  } else {
                    console.error(`[auto-caption] no fresh caption for workflow ${workflowId}; reusing the last one`);
                  }
                }
              } catch (captionErr) {
                console.error("[auto-caption] unexpected error; reusing the last caption:", captionErr);
              }

              const { data: cycled, error: cycleError } = await supabaseAdmin
                .from("content")
                .insert({
                  user_id: userId,
                  workflow_id: workflowId,
                  type: template.type,
                  title: cloneTitle,
                  caption: cloneCaption,
                  hashtags: cloneHashtags,
                  image_url: template.image_url,
                  platform: template.platform || "instagram",
                  status: "queued",
                })
                .select("id, type, status")
                .single();

              if (cycleError || !cycled) {
                console.error("Rotate content insert error:", cycleError);
                await insertRun(supabaseAdmin, {
                  schedule_slot_id: slot.id,
                  workflow_id: workflowId,
                  run_date: runDate,
                  status: "failed",
                  content_id: null,
                  error_message:
                    cycleError?.message ||
                    "Failed to rotate content for this workflow.",
                });

                return {
                  scheduleSlotId: slot.id,
                  workflowId,
                  status: "failed",
                  detail: "Failed to rotate content.",
                };
              }

              queuedContent = cycled;
            }
          }

          const { data: claimedContent, error: claimError } =
            await supabaseAdmin
              .from("content")
              .update({ status: "publishing" })
              .eq("id", queuedContent.id)
              .eq("status", "queued")
              .select()
              .maybeSingle();

          if (claimError || !claimedContent) {
            await insertRun(supabaseAdmin, {
              schedule_slot_id: slot.id,
              workflow_id: workflowId,
              run_date: runDate,
              status: "skipped",
              content_id: queuedContent.id,
              error_message:
                "Content was already claimed by another schedule slot.",
            });

            return {
              scheduleSlotId: slot.id,
              workflowId,
              status: "skipped",
              detail: "Content already claimed.",
            };
          }

          try {
            const { data: workflowAccounts, error: waError } =
              await supabaseAdmin
                .from("workflow_accounts")
                .select("platform, account_id")
                .eq("workflow_id", workflowId);

            if (waError) {
              throw new Error(waError.message);
            }

            const accounts = (workflowAccounts ?? []).filter(
              (acc) => typeof acc.account_id === "string" && acc.account_id.trim().length > 0
            );
            if (accounts.length === 0) {
              const missingMsg = `Missing explicit account_id on workflow_accounts for workflow ${workflowId}.`;
              await insertRun(supabaseAdmin, {
                schedule_slot_id: slot.id,
                workflow_id: workflowId,
                run_date: runDate,
                status: "failed",
                content_id: claimedContent.id,
                error_message: missingMsg,
                failure_reason: "account_missing",
                attempt_count: 1,
                next_retry_at: null,
                locked_until: null,
              });
              throw new Error(missingMsg);
            }
            // Skip accounts the user has disconnected; record why instead of failing the whole run.
            const { data: accountStates } = await supabaseAdmin
              .from("accounts")
              .select("id, connected")
              .in("id", accounts.map((acc) => acc.account_id as string));
            const disconnectedIds = new Set(
              (accountStates ?? [])
                .filter((row: { id: string; connected: boolean | null }) => row.connected === false)
                .map((row: { id: string }) => row.id)
            );
            const skippedTargets: PublishTarget[] = accounts.filter((acc) =>
              disconnectedIds.has(acc.account_id as string)
            );
            const targets: PublishTarget[] = accounts.filter(
              (acc) => !disconnectedIds.has(acc.account_id as string)
            );
            if (targets.length === 0) {
              throw new PublishBatchError(
                "All accounts for this workflow are disconnected. Reconnect them on /accounts.",
                buildPlatformResults([], skippedTargets)
              );
            }
            const skippedNotes = skippedTargets.map(
              (acc) => `${acc.platform}[${acc.account_id}]: skipped, account disconnected (reconnect on /accounts)`
            );

            const batch = await publishAcrossTargetsIsolated({
              supabaseAdmin,
              userId,
              contentId: claimedContent.id,
              workflowId,
              targets,
            });

            if (batch.succeededCount === 0) {
              throw new PublishBatchError(
                batch.errors.join(" | ") || "All targets failed.",
                buildPlatformResults(batch.outcomes, skippedTargets)
              );
            }

            await supabaseAdmin
              .from("content")
              .update({
                status: "published",
                published_at: new Date().toISOString(),
              })
              .eq("id", claimedContent.id);

            for (const outcome of batch.outcomes) {
              if (outcome.ok && outcome.accountId) {
                await recordPublication({
                  supabaseAdmin,
                  userId,
                  accountId: outcome.accountId,
                  platform: outcome.platform,
                  contentId: claimedContent.id,
                  scheduleRunId: claimedRunId,
                  externalPostId: outcome.externalPostId ?? null,
                  metadata: {
                    source: "workflow_slot",
                    workflowId,
                    scheduleSlotId: slot.id,
                    attempts: outcome.attempts,
                  },
                });
              }
            }

            await insertRun(supabaseAdmin, {
              schedule_slot_id: slot.id,
              workflow_id: workflowId,
              run_date: runDate,
              status: "success",
              content_id: claimedContent.id,
              platform_results: buildPlatformResults(batch.outcomes, skippedTargets),
              failure_reason:
                batch.failedCount > 0 || skippedNotes.length > 0 ? "partial_failure" : null,
              error_message:
                batch.failedCount > 0 || skippedNotes.length > 0
                  ? `Partial (${batch.succeededCount}/${targets.length + skippedNotes.length}): ${[...batch.errors, ...skippedNotes].join(" | ")}`
                  : null,
            });

            return {
              scheduleSlotId: slot.id,
              workflowId,
              status: "success",
              detail:
                batch.failedCount > 0
                  ? `Partial (${batch.succeededCount}/${targets.length}): ${batch.errors.join(" | ")}`
                  : undefined,
              targets: batch.outcomes,
            };
          } catch (publishError) {
            await supabaseAdmin
              .from("content")
              .update({ status: "queued" })
              .eq("id", claimedContent.id);

            const message = getErrorMessage(publishError);

            await insertRun(supabaseAdmin, {
              schedule_slot_id: slot.id,
              workflow_id: workflowId,
              run_date: runDate,
              status: "failed",
              content_id: claimedContent.id,
              error_message: message,
              platform_results:
                publishError instanceof PublishBatchError ? publishError.results : null,
            });

            return {
              scheduleSlotId: slot.id,
              workflowId,
              status: "failed",
              detail: message,
            };
          }
        }
      );

      slotResults = settledSlots.map((res, idx) => {
        if (res.status === "fulfilled") return res.value;
        const fallback = dueSlots[idx];
        return {
          scheduleSlotId: fallback?.slot.id || "unknown",
          workflowId: fallback?.workflowId || "unknown",
          status: "failed",
          detail: getErrorMessage(res.reason),
        };
      });
    }

    const dueCalendarRows: Array<{
      row: Record<string, unknown>;
      platform: string;
    }> = [];

    const { data: calendarRows, error: calendarError } = await supabaseAdmin
      .from("calendar_posts")
      .select(
        "id, user_id, account_id, platform, scheduled_date, scheduled_time, timezone, media_url, caption, status"
      )
      .eq("status", "scheduled");

    if (calendarError) {
      console.error("Calendar posts lookup error:", calendarError);
    } else {
      for (const row of calendarRows ?? []) {
        const platform = (row.platform || "").trim().toLowerCase();
        if (!platform || EXCLUDED_CALENDAR_PLATFORMS.has(platform)) {
          continue;
        }

        const tz = normalizeTimeZone(row.timezone);
        const localDate = getZonedDateString(now, tz);
        const localMinutes = getZonedTimeMinutes(now, tz);
        const slotMinutes = timeStringToMinutes(
          String(row.scheduled_time).slice(0, 5)
        );

        const elapsedSinceSlot =
          (localMinutes - slotMinutes + MINUTES_PER_DAY) % MINUTES_PER_DAY;
        const isPastOrWithinWindow =
          elapsedSinceSlot >= 0 && elapsedSinceSlot < WINDOW_MINUTES;

        const matchesDateOrRollover = isCalendarPostDueWithFullDateRollover({
          scheduledDate: String(row.scheduled_date || ""),
          scheduledMinutesOfDay: slotMinutes,
          localDate,
          localMinutesOfDay: localMinutes,
          windowMinutes: WINDOW_MINUTES,
        });

        if (!matchesDateOrRollover || !isPastOrWithinWindow) continue;
        dueCalendarRows.push({ row, platform });
      }
    }

    const settledCalendar = await runWithConcurrencyLimit(
      dueCalendarRows,
      MAX_CONCURRENT_ACCOUNT_LOOPS,
      async ({ row, platform }) => {
        const { data: claimed, error: claimErr } = await supabaseAdmin
          .from("calendar_posts")
          .update({ status: "publishing" })
          .eq("id", row.id)
          .eq("status", "scheduled")
          .select()
          .maybeSingle();

        if (claimErr || !claimed) {
          return {
            id: row.id,
            platform,
            status: "skipped",
            detail: "Already claimed",
          };
        }

        try {
          const isVideo = /\.(mp4|mov|webm|m4v|ogg)(\?|$)/i.test(
            claimed.media_url || ""
          );

          const contentType = isVideo
            ? platform === "instagram" || platform === "tiktok"
              ? "reel"
              : "video"
            : "post";

          const { data: contentRow, error: contentErr } = await supabaseAdmin
            .from("content")
            .insert({
              user_id: claimed.user_id,
              workflow_id: null,
              type: contentType,
              title: claimed.caption ? claimed.caption.slice(0, 80) : null,
              caption: claimed.caption,
              hashtags: [],
              image_url: claimed.media_url,
              status: "queued",
              platform,
            })
            .select("id")
            .single();

          if (contentErr || !contentRow) {
            throw new Error(
              contentErr?.message ||
                "Failed to create content for calendar post"
            );
          }

          const batch = await publishAcrossTargetsIsolated({
            supabaseAdmin,
            userId: claimed.user_id,
            contentId: contentRow.id,
            workflowId: null,
            targets: [{ platform, account_id: claimed.account_id }],
          });

          if (batch.succeededCount === 0) {
            throw new Error(
              batch.errors.join(" | ") || "Calendar publish failed"
            );
          }

          await supabaseAdmin
            .from("content")
            .update({
              status: "published",
              published_at: new Date().toISOString(),
            })
            .eq("id", contentRow.id);

          await supabaseAdmin
            .from("calendar_posts")
            .update({
              status: "published",
              published_at: new Date().toISOString(),
              error_message: null,
            })
            .eq("id", claimed.id);

          for (const outcome of batch.outcomes) {
            if (outcome.ok && outcome.accountId) {
              await recordPublication({
                supabaseAdmin,
                userId: claimed.user_id,
                accountId: outcome.accountId,
                platform: outcome.platform,
                contentId: contentRow.id,
                calendarPostId: claimed.id,
                metadata: {
                  source: "calendar_post",
                  calendarPostId: claimed.id,
                  attempts: outcome.attempts,
                },
              });
            }
          }

          return {
            id: claimed.id,
            platform,
            status: "success",
          };
        } catch (err) {
          const message = getErrorMessage(err);

          await supabaseAdmin
            .from("calendar_posts")
            .update({
              status: "failed",
              error_message: message,
            })
            .eq("id", claimed.id);

          return {
            id: claimed.id,
            platform,
            status: "failed",
            detail: message,
          };
        }
      }
    );

    const calendarResults = settledCalendar.map((res, idx) => {
      if (res.status === "fulfilled") return res.value;
      const fallback = dueCalendarRows[idx];
      return {
        id: fallback?.row?.id || "unknown",
        platform: fallback?.platform,
        status: "failed",
        detail: getErrorMessage(res.reason),
      };
    });

    return NextResponse.json({
      success: true,
      checkedAt: now.toISOString(),
      dueSlotCount: dueSlots.length,
      results: slotResults,
      calendarResults,
    });
  } catch (error) {
    console.error("Scheduler run error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Scheduler run failed.",
      },
      { status: 500 }
    );
  }
}

function isAuthReconnectError(message: string): boolean {
  return isReauthErrorMessage(message);
}

async function flagAccountReconnectNeeded(
  supabaseAdmin: SupabaseClient,
  userId: string,
  platform: string,
  accountId: string | null,
  reason: string
) {
  if (!isAuthReconnectError(reason)) return;

  // Never touch accounts other than the exact one that failed.
  if (!accountId) return;

  try {
    await supabaseAdmin
      .from("accounts")
      .update({ connected: false })
      .eq("id", accountId)
      .eq("user_id", userId);

    const { data: accRow } = await supabaseAdmin
      .from("accounts")
      .select("account_name")
      .eq("id", accountId)
      .maybeSingle();
    const pretty = platformLabel(platform);
    await notifyUser(supabaseAdmin, {
      userId,
      kind: "login_expired",
      severity: "warning",
      title: `Reconnect ${pretty} to keep posting`,
      body: `Your ${pretty} login${accRow?.account_name ? ` for ${accRow.account_name}` : ""} expired or was revoked. Posts to it are paused and your queued posts are safe. Reconnect it on the Accounts page.`,
      actionUrl: "/accounts",
      actionLabel: "Reconnect",
      // At most one alert per account every 3 days while it stays broken.
      dedupeKey: `login_expired:${accountId}:${Math.floor(Date.now() / (3 * 24 * 3600 * 1000))}`,
    });
  } catch (err) {
    console.error("Failed to flag account reconnect state:", err);
  }
}

async function recoverStuckPublishingContent(supabaseAdmin: SupabaseClient) {
  // Never blind-requeue: the post may already be live on the platform (double post).
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data, error } = await supabaseAdmin
    .from("content")
    .select("id, workflow_id, updated_at")
    .eq("status", "publishing")
    .lt("updated_at", tenMinutesAgo)
    .limit(50);
  if (error) {
    console.error("recoverStuckPublishingContent query failed:", error);
    return;
  }
  for (const row of data ?? []) {
    console.error("STUCK_PUBLISHING_CONTENT needs manual review (not requeued):", row.id, row.workflow_id);
  }
}

async function recordPublication(params: {
  supabaseAdmin: SupabaseClient;
  userId: string;
  accountId: string | null;
  platform: string;
  contentId?: string | null;
  calendarPostId?: string | null;
  scheduleRunId?: string | null;
  platformPostId?: string | null;
  externalPostId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const cleanAccountId =
    typeof params.accountId === "string" && params.accountId.trim()
      ? params.accountId.trim()
      : null;
  if (!cleanAccountId) {
    console.warn("Skipping publications insert: missing explicit account_id");
    return { ok: false, skipped: true as const };
  }

  const resolvedPlatformPostId =
    typeof params.platformPostId === "string" && params.platformPostId.trim()
      ? params.platformPostId.trim()
      : typeof params.externalPostId === "string" && params.externalPostId.trim()
      ? params.externalPostId.trim()
      : null;

  const rowPayload = {
    user_id: params.userId,
    account_id: cleanAccountId,
    platform: (params.platform || "").trim().toLowerCase(),
    content_id: params.contentId ?? null,
    calendar_post_id: params.calendarPostId ?? null,
    schedule_run_id: params.scheduleRunId ?? null,
    external_post_id: resolvedPlatformPostId,
    status: "published",
    published_at: new Date().toISOString(),
    metadata: {
      ...(params.metadata ?? {}),
      ...(resolvedPlatformPostId ? { platform_post_id: resolvedPlatformPostId } : {}),
    },
  };

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { error } = await params.supabaseAdmin.from("publications").insert(rowPayload);
    if (!error) {
      return { ok: true, attempts: attempt, platformPostId: resolvedPlatformPostId };
    }
    lastError = error;
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }

  console.error("Failed to record publication after retries:", lastError);

  if (params.scheduleRunId) {
    await params.supabaseAdmin
      .from("workflow_schedule_runs")
      .update({
        status: "needs_review",
        failure_reason: "publication_record_failed",
        next_retry_at: null,
        locked_until: null,
        ...(resolvedPlatformPostId ? { platform_post_id: resolvedPlatformPostId } : {}),
        error_message: `Platform post succeeded (${resolvedPlatformPostId ?? "unknown_id"}), but recording publication failed after retries.`,
      })
      .eq("id", params.scheduleRunId);
  }

  await reportProjectIncident({
    fingerprint: `publication-record-needs-review:${params.platform}:${resolvedPlatformPostId ?? "unknown"}`,
    source: "watchdog_probe",
    severity: "critical",
    category: "publishing",
    title: `Publication Audit Insert Failed (Needs Review) - ${params.platform}`,
    summary: `Platform post succeeded (platform_post_id=${resolvedPlatformPostId ?? "none"}), but publications insert failed after retries. Do not requeue automatically.`,
    recommendedAction: `Verify platform_post_id=${resolvedPlatformPostId ?? "none"} on ${params.platform} and reconcile public.publications manually without requeueing.`,
    affectedRouteOrFeature: "/api/cron/scheduler",
    affectedUserId: params.userId,
  }).catch(() => {});

  return { ok: false, attempts: 3, platformPostId: resolvedPlatformPostId, error: lastError };
}
async function insertRun(
  supabaseAdmin: SupabaseClient,
  run: ScheduleRunInsert
) {
  const finalized = await supabaseAdmin
    .from("workflow_schedule_runs")
    .update({ ...run, locked_until: null })
    .eq("schedule_slot_id", run.schedule_slot_id)
    .eq("run_date", run.run_date)
    .eq("status", "running")
    .select("id");

  const { error } = finalized.data && finalized.data.length > 0
    ? { error: null }
    : await supabaseAdmin.from("workflow_schedule_runs").insert(run);

  if (error && !isDuplicatePublicationError(error)) {
    console.error("Failed to insert workflow_schedule_run:", error);
  }

  if (run.status === "failed") {
    const runRecord = run as unknown as Record<string, unknown>;
    const platformName =
      typeof runRecord.platform === "string" && runRecord.platform.trim()
        ? runRecord.platform.trim()
        : "Social";
    const affectedUserId =
      typeof runRecord.user_id === "string" && runRecord.user_id.trim()
        ? runRecord.user_id.trim()
        : null;
    const errMsg =
      typeof runRecord.error_message === "string" && runRecord.error_message.trim()
        ? runRecord.error_message.trim()
        : "Scheduled social post failed.";
    const accountIdFromRun = typeof runRecord.account_id === "string" && runRecord.account_id.trim() ? runRecord.account_id.trim() : null;
    const reasonCode = (typeof run.failure_reason === "string" && run.failure_reason) || classifyAccountFailureReason({ accountId: accountIdFromRun, errorMessage: errMsg });
    const isMissing = reasonCode === "account_missing";
    const isDisconnected = reasonCode === "account_disconnected" || /token|oauth|expired|reconnect|unauthorized|permission/i.test(errMsg);
    await reportProjectIncident({
      fingerprint: `scheduler-publish-failed:${reasonCode}:${platformName}:${errMsg.slice(0, 60)}`,
      source: "watchdog_probe",
      severity: isMissing || isDisconnected ? "warning" : "critical",
      category: isDisconnected ? "oauth_token" : "publishing",
      title: isMissing
        ? `Scheduled ${platformName} Publish Failed (Account Missing)`
        : isDisconnected
        ? `Scheduled ${platformName} Publish Failed (Account Disconnected)`
        : `Scheduled ${platformName} Publish Failed`,
      summary: `[${reasonCode}] ${errMsg}`,
      recommendedAction: isMissing
        ? "Select and connect a valid social account for this workflow/post."
        : isDisconnected
        ? "Prompt user to reconnect their disconnected social account on /accounts."
        : "Check media URL accessibility and platform publish API response.",
      affectedRouteOrFeature: "/api/cron/scheduler",
      affectedUserId,
    }).catch(() => {});
  }
}






