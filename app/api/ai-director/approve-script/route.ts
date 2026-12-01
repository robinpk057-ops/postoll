import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { validateSafetyText } from "@/lib/safety-guardrail";

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const jobId = String(body?.jobId || "").trim();
    const updatedStoryboard = body?.storyboard;

    if (!jobId) {
      return NextResponse.json({ error: "'jobId' is required." }, { status: 400 });
    }

    const { data: job, error: jobErr } = await supabase
      .from("generation_jobs")
      .select("id, user_id, approval_status, storyboard_json")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .single();

    if (jobErr || !job) {
      return NextResponse.json({ error: "Generation job not found." }, { status: 404 });
    }

    const nextStoryboard =
      updatedStoryboard && typeof updatedStoryboard === "object"
        ? { ...(job.storyboard_json || {}), ...updatedStoryboard }
        : job.storyboard_json || {};

    const safetyText = JSON.stringify(nextStoryboard);
    const safetyCheck = validateSafetyText(safetyText);
    if (!safetyCheck.allowed) {
      return NextResponse.json({ error: safetyCheck.reason }, { status: 400 });
    }

    const { data: updatedJob, error: updateErr } = await supabase
      .from("generation_jobs")
      .update({
        approval_status: "approved",
        storyboard_json: nextStoryboard,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (updateErr || !updatedJob) {
      return NextResponse.json(
        { error: updateErr?.message || "Failed to approve script." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      job: updatedJob,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to approve script.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
