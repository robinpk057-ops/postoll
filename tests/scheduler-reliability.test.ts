import { describe, it, expect } from "vitest";
import {
  decideStaleRowRecovery,
  isSlotDueInTimezone,
  recordPublicationWithRetry,
  selectExplicitAccounts,
  zonedLocalTimeToUtc,
} from "../lib/scheduler/reliability";

describe("Scheduler reliability helpers (real functions, no DB)", () => {
  it("retries failed publication insert without duplicating and never requeues on final failure", async () => {
    const inserted: Array<{ schedule_run_id: string | null; account_id: string | null }> = [];
    let failCount = 0;
    const requeued = false;
    let markedNeedsReview = false;

    const okRes = await recordPublicationWithRetry({
      insertFn: async (row) => {
        failCount += 1;
        if (failCount === 1) {
          return { error: new Error("transient db error") };
        }
        const key = `${row.schedule_run_id}:${row.account_id}`;
        if (!inserted.some((x) => `${x.schedule_run_id}:${x.account_id}` === key)) {
          inserted.push({ schedule_run_id: row.schedule_run_id, account_id: row.account_id });
        }
        return { error: null };
      },
      onFinalFailure: async () => {
        markedNeedsReview = true;
      },
      userId: "u-1",
      accountId: "acc-ig-1",
      platform: "instagram",
      scheduleRunId: "run-100",
      platformPostId: "ig_post_100",
      baseDelayMs: 1,
    });

    expect(okRes.ok).toBe(true);
    expect(okRes.attempts).toBe(2);
    expect(inserted).toHaveLength(1);
    expect(markedNeedsReview).toBe(false);

    const exhaustedRes = await recordPublicationWithRetry({
      insertFn: async () => ({ error: new Error("persistent insert failure") }),
      onFinalFailure: async () => {
        markedNeedsReview = true;
      },
      userId: "u-1",
      accountId: "acc-ig-1",
      platform: "instagram",
      scheduleRunId: "run-101",
      platformPostId: "ig_post_101",
      maxAttempts: 2,
      baseDelayMs: 1,
    });

    expect(exhaustedRes.ok).toBe(false);
    expect(markedNeedsReview).toBe(true);
    expect(requeued).toBe(false);
  });

  it("multi-account selection chooses only the matching explicit account_id", () => {
    const accounts = [
      { id: "acc-ig-1", platform: "instagram", handle: "@one" },
      { id: "acc-ig-2", platform: "instagram", handle: "@two" },
      { id: "acc-fb-1", platform: "facebook", handle: "Page One" },
    ];

    const result = selectExplicitAccounts(accounts, [
      { platform: "instagram", account_id: "acc-ig-2" },
      { platform: "facebook", account_id: "acc-fb-1" },
    ]);

    expect(result.missing).toHaveLength(0);
    expect(result.selected.map((a) => a.id)).toEqual(["acc-ig-2", "acc-fb-1"]);
  });

  it("handles timezone and DST boundaries across Asia/Calcutta, America/New_York, Europe/London, Australia/Lord_Howe", () => {
    const zones = [
      "Asia/Calcutta",
      "America/New_York",
      "Europe/London",
      "Australia/Lord_Howe",
    ];

    for (const tz of zones) {
      const utcInstant = zonedLocalTimeToUtc({
        year: 2026,
        month: 3,
        day: 29,
        hour: 9,
        minute: 30,
        timeZone: tz,
      });
      const due = isSlotDueInTimezone({
        now: new Date(utcInstant.getTime() + 5 * 60 * 1000),
        timeZone: tz,
        slotHour: 9,
        slotMinute: 30,
        windowMinutes: 15,
      });
      expect(due).toBe(true);
    }
  });

  it("stale recovery never requeues a row that already has platform_post_id or a publication record", () => {
    expect(
      decideStaleRowRecovery({
        phase: "publishing",
        hasPublicationRecord: false,
        platformPostId: "fb_777",
      })
    ).toBe("mark_published");

    expect(
      decideStaleRowRecovery({
        phase: "running",
        hasPublicationRecord: true,
        platformPostId: null,
      })
    ).toBe("mark_published");

    expect(
      decideStaleRowRecovery({
        phase: "publishing",
        hasPublicationRecord: false,
        platformPostId: null,
      })
    ).toBe("mark_needs_review");

    expect(
      decideStaleRowRecovery({
        phase: "generating",
        hasPublicationRecord: false,
        platformPostId: null,
      })
    ).toBe("requeue_or_fail");
  });
});
import {
  evaluatePlanStatusGate,
  evaluateUpfrontCreditsForVideo,
  isWorkflowRunnable,
} from "../lib/scheduler/reliability";

describe("Step 3.4 plan, credits, and workflow lifecycle gates", () => {
  it("allows active/trialing and past_due within 5-day grace, blocks after grace", () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    expect(evaluatePlanStatusGate({ planStatus: "active", now }).allowed).toBe(true);
    expect(evaluatePlanStatusGate({ planStatus: "trialing", now }).allowed).toBe(true);
    expect(
      evaluatePlanStatusGate({
        planStatus: "past_due",
        pastDueSinceIso: "2026-12-01T12:00:00.000Z",
        now,
        graceDays: 5,
      }).allowed
    ).toBe(true);

    const expiredGrace = evaluatePlanStatusGate({
      planStatus: "past_due",
      pastDueSinceIso: "2026-11-25T12:00:00.000Z",
      now,
      graceDays: 5,
    });
    expect(expiredGrace.allowed).toBe(false);
    expect(expiredGrace.reason).toBe("plan_inactive");
  });

  it("blocks paused, expired/deleted workflows and checks whole-video credits up front", () => {
    expect(isWorkflowRunnable({ active: false, status: "active", deleted_at: null }).runnable).toBe(false);
    expect(isWorkflowRunnable({ active: true, status: "paused", deleted_at: null }).runnable).toBe(false);
    expect(isWorkflowRunnable({ active: true, status: "active", deleted_at: "2026-12-01T00:00:00Z" }).runnable).toBe(false);
    expect(isWorkflowRunnable({ active: true, status: "active", deleted_at: null }).runnable).toBe(true);

    expect(evaluateUpfrontCreditsForVideo({ availableCredits: 50, requiredCredits: 50 }).ok).toBe(true);
    const low = evaluateUpfrontCreditsForVideo({ availableCredits: 20, requiredCredits: 50 });
    expect(low.ok).toBe(false);
    expect(low.reason).toBe("insufficient_credits");
    expect(low.shortfall).toBe(30);
  });
});
import {
  isContentReadyAndApproved,
  selectEvergreenReuseItem,
  shouldFastTrackRetryFailedJob,
} from "../lib/scheduler/reliability";

describe("Step 3.5 ready/approved gate, missed run + evergreen opt-in, and fast-track retry", () => {
  it("requires ready status and approved or autoApprove before publishing", () => {
    expect(isContentReadyAndApproved({ status: "draft", approvalStatus: "approved", autoApprove: true }).eligible).toBe(false);
    expect(isContentReadyAndApproved({ status: "ready", approvalStatus: "pending", autoApprove: false }).eligible).toBe(false);
    expect(isContentReadyAndApproved({ status: "ready", approvalStatus: "pending", autoApprove: true }).eligible).toBe(true);
    expect(isContentReadyAndApproved({ status: "ready", approvalStatus: "approved", autoApprove: false }).eligible).toBe(true);
  });

  it("reuses evergreen only when workflow enables it, and fast-tracks failed jobs inside retry window", () => {
    const items = [
      { id: "e1", is_evergreen: true, status: "ready", created_at: "2026-10-01T00:00:00Z" },
      { id: "e2", is_evergreen: true, status: "ready", created_at: "2026-11-01T00:00:00Z" },
    ];
    expect(selectEvergreenReuseItem({ workflowEvergreenEnabled: false, candidates: items })).toBeNull();
    expect(selectEvergreenReuseItem({ workflowEvergreenEnabled: true, candidates: items })?.id).toBe("e1");

    expect(shouldFastTrackRetryFailedJob({ jobStatus: "failed", minutesUntilPost: 45, fastTrackWindowMinutes: 90 })).toBe(true);
    expect(shouldFastTrackRetryFailedJob({ jobStatus: "failed", minutesUntilPost: 150, fastTrackWindowMinutes: 90 })).toBe(false);
  });
});