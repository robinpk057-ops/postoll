import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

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
    const { jobId } = await context.params;
    if (!jobId) {
      return NextResponse.json({ error: "Missing jobId" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "pause").toLowerCase();
    const feedback = typeof body?.feedback === "string" ? body.feedback.trim() : "";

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
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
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
        return NextResponse.json({ error: upErr.message }, { status: 500 });
      }
      return NextResponse.json({ ok: true, job: updatedJob });
    }

    // Pause ONLY this specific content item and capture user feedback for future generations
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
      return NextResponse.json({ error: pauseErr.message }, { status: 500 });
    }

    // Prevent only this content row from auto-publishing if already queued
    if (existingJob.output_post_id) {
      await db
        .from("content")
        .update({ status: "paused" })
        .eq("id", existingJob.output_post_id)
        .eq("user_id", user.id);
    }

    // Feed user suggestion/feedback into workflow memory so Production Manager applies it from next run onwards
    if (feedback && existingJob.workflow_id) {
      const { data: wf } = await db
        .from("workflows")
        .select("recent_angles")
        .eq("id", existingJob.workflow_id)
        .maybeSingle();

      const prevAngles = Array.isArray(wf?.recent_angles) ? wf.recent_angles : [];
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
        .eq("id", existingJob.workflow_id);
    }

    return NextResponse.json({
      ok: true,
      job: updatedJob,
      feedbackCaptured: Boolean(feedback),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update content pause state.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const { jobId } = await context.params;
    if (!jobId) {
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
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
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
      return NextResponse.json({ error: delErr.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, deletedJobId: jobId });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to delete generated script.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
