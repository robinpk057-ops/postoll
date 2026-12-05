// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

const jobPatchSchema = z
  .object({
    action: z.enum(["pause", "resume"]).optional(),
    feedback: z.string().trim().max(1000).optional(),
  })
  .strict();

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-director-job-patch:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const { jobId } = await context.params;
    if (!jobId || jobId.length > 128) {
      return NextResponse.json({ error: "Missing jobId" }, { status: 400 });
    }

    const rawBody: unknown = await req.json().catch(() => ({}));
    const parsed = jobPatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const action = parsed.data.action || "pause";
    const feedback = parsed.data.feedback || "";

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = getAdminSupabase() || supabase;

    const { data: existingJob, error: fetchErr } = await db
      .from("generation_jobs")
      .select("id, user_id, workflow_id, status, storyboard_json, output_post_id")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchErr) {
      console.error("job PATCH fetch error:", fetchErr);
      return NextResponse.json({ error: "Failed to load job." }, { status: 500 });
    }
    if (!existingJob) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    const currentSb =
      existingJob.storyboard_json && typeof existingJob.storyboard_json === "object"
        ? (existingJob.storyboard_json as Record<string, unknown>)
        : {};

    if (action === "resume") {
      const nextSb = {
        ...currentSb,
        paused: false,
        resumed_at: new Date().toISOString(),
      };
      const restoredStatus = String(currentSb.previous_status || "completed");
      const { data: updatedJob, error: upErr } = await db
        .from("generation_jobs")
        .update({
          status: restoredStatus,
          storyboard_json: nextSb,
          updated_at: new Date().toISOString(),
        })
        .eq("id", jobId)
        .eq("user_id", user.id)
        .select("*")
        .single();

      if (upErr) {
        console.error("job resume error:", upErr);
        return NextResponse.json({ error: "Failed to resume job." }, { status: 500 });
      }
      return NextResponse.json({ ok: true, job: updatedJob });
    }

    const nextSb = {
      ...currentSb,
      paused: true,
      previous_status:
        existingJob.status && existingJob.status !== "paused"
          ? existingJob.status
          : currentSb.previous_status || "completed",
      paused_at: new Date().toISOString(),
      pause_feedback: feedback || null,
    };

    const { data: updatedJob, error: pauseErr } = await db
      .from("generation_jobs")
      .update({
        status: "paused",
        storyboard_json: nextSb,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (pauseErr) {
      console.error("job pause error:", pauseErr);
      return NextResponse.json({ error: "Failed to pause job." }, { status: 500 });
    }

    if (existingJob.output_post_id) {
      await db
        .from("content")
        .update({ status: "paused" })
        .eq("id", existingJob.output_post_id)
        .eq("user_id", user.id);
    }

    if (feedback && existingJob.workflow_id) {
      const { data: wf } = await db
        .from("workflows")
        .select("id, recent_angles")
        .eq("id", existingJob.workflow_id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (wf) {
        const prevAngles = Array.isArray(wf.recent_angles) ? wf.recent_angles : [];
        const feedbackLearning = {
          date: new Date().toISOString().slice(0, 10),
          hook: "USER FEEDBACK & MANAGER DIRECTIVE (APPLY NEXT GENERATION ONWARDS)",
          angleSummary: feedback,
        };

        await db
          .from("workflows")
          .update({
            recent_angles: [...prevAngles, feedbackLearning].slice(-30),
          })
          .eq("id", wf.id)
          .eq("user_id", user.id);
      }
    }

    return NextResponse.json({
      ok: true,
      job: updatedJob,
      feedbackCaptured: Boolean(feedback),
    });
  } catch (err) {
    console.error("job PATCH error:", err);
    return NextResponse.json(
      { error: "Failed to update content pause state." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-director-job-delete:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const { jobId } = await context.params;
    if (!jobId || jobId.length > 128) {
      return NextResponse.json({ error: "Missing jobId" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = getAdminSupabase() || supabase;

    const { data: existingJob, error: fetchErr } = await db
      .from("generation_jobs")
      .select("id, user_id, output_post_id")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchErr) {
      console.error("job DELETE fetch error:", fetchErr);
      return NextResponse.json({ error: "Failed to load job." }, { status: 500 });
    }

    if (!existingJob) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    if (existingJob.output_post_id) {
      await db
        .from("content")
        .delete()
        .eq("id", existingJob.output_post_id)
        .eq("user_id", user.id);
    }

    const { error: delErr } = await db
      .from("generation_jobs")
      .delete()
      .eq("id", jobId)
      .eq("user_id", user.id);

    if (delErr) {
      console.error("job DELETE error:", delErr);
      return NextResponse.json({ error: "Failed to delete generated script." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, deletedJobId: jobId });
  } catch (err) {
    console.error("job DELETE error:", err);
    return NextResponse.json(
      { error: "Failed to delete generated script." },
      { status: 500 }
    );
  }
}