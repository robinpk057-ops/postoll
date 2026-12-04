// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";
import { validateSafetyText } from "@/lib/safety-guardrail";

const approveScriptSchema = z
  .object({
    jobId: z.string().trim().min(1).max(128),
    storyboard: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-director-approve-script:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json().catch(() => ({}));
    const parsed = approveScriptSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid 'jobId' is required." },
        { status: 400 }
      );
    }

    const { jobId, storyboard: updatedStoryboard } = parsed.data;

    const { data: job, error: jobErr } = await supabase
      .from("generation_jobs")
      .select("id, user_id, approval_status, storyboard_json")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .single();

    if (jobErr || !job) {
      return NextResponse.json({ error: "Generation job not found." }, { status: 404 });
    }

    const baseStoryboard =
      job.storyboard_json && typeof job.storyboard_json === "object" && !Array.isArray(job.storyboard_json)
        ? (job.storyboard_json as Record<string, unknown>)
        : {};

    const nextStoryboard = updatedStoryboard
      ? { ...baseStoryboard, ...updatedStoryboard }
      : baseStoryboard;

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
      console.error("approve-script update error:", updateErr);
      return NextResponse.json(
        { error: "Failed to approve script." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      job: updatedJob,
    });
  } catch (err: unknown) {
    console.error("approve-script error:", err);
    return NextResponse.json(
      { error: "Failed to approve script." },
      { status: 500 }
    );
  }
}