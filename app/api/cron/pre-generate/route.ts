// Auth type: (b) cron secret via verifyCronSecret
import { dispatchApprovalEmail } from "@/lib/approval";
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";
import { evaluatePlanStatusGate, shouldFastTrackRetryFailedJob, evaluateUpfrontCreditsForVideo, isWorkflowRunnable } from "@/lib/scheduler/reliability";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const PRE_GEN_LEAD_HOURS = 8;
const PRE_GEN_LEAD_MINUTES = PRE_GEN_LEAD_HOURS * 60;
const READY_TARGET_HOURS = 4;
const APPROVAL_NOTIFY_MINUTES = 60;
const FAST_TRACK_MINUTES = 90;
const CONCURRENCY_CHUNK_SIZE = 25;

function getNextSlotDate(dayOfWeek: number, postTime: string, now: Date): Date {
  const [hh, mm, ss] = String(postTime || "10:00:00").split(":").map(Number);
  const candidate = new Date(now);
  candidate.setHours(hh || 10, mm || 0, ss || 0, 0);
  const diffDays = (dayOfWeek - now.getDay() + 7) % 7;
  candidate.setDate(now.getDate() + diffDays);
  if (diffDays === 0 && candidate.getTime() < now.getTime() - 60_000) {
    candidate.setDate(candidate.getDate() + 7);
  }
  return candidate;
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json(
      { error: "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" },
      { status: 500 }
    );
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const now = new Date();
  const leadWindowEnd = new Date(now.getTime() + PRE_GEN_LEAD_MINUTES * 60 * 1000);

  const { data: slots, error } = await supabase
    .from("workflow_schedule_slots")
    .select("id, workflow_id, user_id, day_of_week, post_time, content_type, enabled")
    .eq("enabled", true);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const dueSlots = (slots || []).filter((slot) => {
    const slotDt = getNextSlotDate(Number(slot.day_of_week), String(slot.post_time), now);
    return slotDt.getTime() >= now.getTime() && slotDt.getTime() <= leadWindowEnd.getTime();
  });

  const triggered: string[] = [];
  const fastTracked: string[] = [];
  const retried: string[] = [];
  const approvalNotified: string[] = [];
  const origin = req.nextUrl.origin;

  // Bounded chunked execution for smooth handling across 1,000-10,000+ concurrent slots
  for (let i = 0; i < dueSlots.length; i += CONCURRENCY_CHUNK_SIZE) {
    const batch = dueSlots.slice(i, i + CONCURRENCY_CHUNK_SIZE);

    await Promise.all(
      batch.map(async (slot) => {
        const slotDt = getNextSlotDate(Number(slot.day_of_week), String(slot.post_time), now);
        const runDate = slotDt.toISOString().slice(0, 10);
        const minutesUntilPost = Math.max(
          1,
          Math.round((slotDt.getTime() - now.getTime()) / 60_000)
        );
        const isFastTrack = minutesUntilPost <= FAST_TRACK_MINUTES;
        const { data: wfRow } = await supabase
          .from("workflows")
          .select("id, user_id, active, status, deleted_at")
          .eq("id", slot.workflow_id)
          .maybeSingle();

        const wfCheck = isWorkflowRunnable(wfRow);
        if (!wfCheck.runnable) {
          return;
        }

        const ownerId = slot.user_id || wfRow?.user_id;
        if (ownerId) {
          const { data: prof } = await supabase
            .from("profiles")
            .select("plan_status, updated_at, credits")
            .eq("id", ownerId)
            .maybeSingle();

          const planCheck = evaluatePlanStatusGate({
            planStatus: (prof as { plan_status?: string | null } | null)?.plan_status ?? "active",
            pastDueSinceIso: (prof as { updated_at?: string | null } | null)?.updated_at ?? null,
            now,
            graceDays: 5,
          });

          if (!planCheck.allowed) {
            await supabase
              .from("workflow_schedule_slots")
              .update({ enabled: false })
              .eq("id", slot.id);

            await reportProjectIncident({
              fingerprint: `plan-inactive:${ownerId}`,
              source: "watchdog_probe",
              severity: "warning",
              category: "billing_credits",
              title: "Workflow Slot Paused (Plan Inactive)",
              summary: planCheck.detail || "Plan status is inactive or past 5-day grace window.",
              recommendedAction: "Renew or update subscription billing to resume scheduled generation.",
              affectedRouteOrFeature: "/api/cron/pre-generate",
              affectedUserId: ownerId,
            }).catch(() => {});
            return;
          }

          const estimatedVideoCredits = slot.content_type === "video" || slot.content_type === "reel" ? 25 : 0;
          if (estimatedVideoCredits > 0) {
            const availCredits = typeof (prof as { credits?: number } | null)?.credits === "number"
              ? (prof as { credits: number }).credits
              : 0;
            const creditCheck = evaluateUpfrontCreditsForVideo({
              availableCredits: availCredits,
              requiredCredits: estimatedVideoCredits,
            });
            if (!creditCheck.ok) {
              await reportProjectIncident({
                fingerprint: `insufficient-credits:${ownerId}:${slot.id}`,
                source: "watchdog_probe",
                severity: "warning",
                category: "billing_credits",
                title: "Pre-Generation Skipped (Insufficient Credits)",
                summary: `Required ${estimatedVideoCredits} credits up front for video slot, available ${availCredits} (reason: insufficient_credits).`,
                recommendedAction: "Add credits or upgrade plan before next generation run.",
                affectedRouteOrFeature: "/api/cron/pre-generate",
                affectedUserId: ownerId,
              }).catch(() => {});
              return;
            }
          }
        }


        const { data: existing } = await supabase
          .from("generation_jobs")
          .select("id, status, approval_status, storyboard_json")
          .eq("workflow_id", slot.workflow_id)
          .eq("run_date", runDate)
          .limit(1)
          .maybeSingle();

        // Never regenerate or post if user paused this specific item
        if (existing?.status === "paused") {
          return;
        }

        // Send 1-hour-before-post approval notification if content is ready and awaiting approval
        if (
          existing &&
          existing.status === "completed" &&
          existing.approval_status === "pending" &&
          minutesUntilPost <= APPROVAL_NOTIFY_MINUTES
        ) {
          const sb =
            existing.storyboard_json && typeof existing.storyboard_json === "object"
              ? (existing.storyboard_json as Record<string, unknown>)
              : {};
          if (!sb.approval_notified_at) {
            const { data: contentRow } = await supabase
              .from("content")
              .select("id, user_id, title, caption, media_url")
              .eq("generation_job_id", existing.id)
              .maybeSingle();

            if (contentRow?.id && contentRow?.user_id) {
              await dispatchApprovalEmail({
                supabaseAdmin: supabase,
                contentId: contentRow.id,
                userId: contentRow.user_id,
                title: contentRow.title,
                caption: contentRow.caption,
                previewUrl: contentRow.media_url,
                siteUrl: origin,
              }).catch((err) => {
                console.error("[pre-generate] dispatchApprovalEmail error:", err);
              });
            }

            await supabase
              .from("generation_jobs")
              .update({
                storyboard_json: {
                  ...sb,
                  approval_notified_at: now.toISOString(),
                  scheduled_post_at: slotDt.toISOString(),
                },
              })
              .eq("id", existing.id);
            approvalNotified.push(existing.id);
          }
          return;
        }

                const isRetryFastTrack =
          isFastTrack ||
          shouldFastTrackRetryFailedJob({
            jobStatus: existing?.status,
            minutesUntilPost,
            fastTrackWindowMinutes: FAST_TRACK_MINUTES,
          });
        void isRetryFastTrack;
        if (existing && existing.status !== "failed") return;

        const res = await fetch(`${origin}/api/ai-director/run-daily`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cronSecret}`,
          },
          body: JSON.stringify({
            workflowId: slot.workflow_id,
            runDate,
            scheduledForLeadMinutes: minutesUntilPost,
            readyTargetHours: READY_TARGET_HOURS,
            fastTrack: isFastTrack,
            contentType: slot.content_type || undefined,
          }),
        });

        if (res.ok) {
          triggered.push(slot.id);
          if (isFastTrack) fastTracked.push(slot.id);
          if (existing?.status === "failed") retried.push(slot.id);
        }
      })
    );
  }

  return NextResponse.json({
    ok: true,
    leadStartHours: PRE_GEN_LEAD_HOURS,
    readyTargetHours: READY_TARGET_HOURS,
    approvalNotifyMinutes: APPROVAL_NOTIFY_MINUTES,
    checkedSlots: (slots || []).length,
    triggeredCount: triggered.length,
    fastTrackedCount: fastTracked.length,
    retriedFailedCount: retried.length,
    approvalNotifiedCount: approvalNotified.length,
    triggeredSlotIds: triggered,
  });
}

