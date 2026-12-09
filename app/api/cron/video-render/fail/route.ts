import { NextRequest, NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/security/cron";
import { MAX_RENDER_ATTEMPTS, failAndRefund, isUuid, renderDb } from "@/lib/video-studio/render-api";

// Auth type: (b) cron secret via verifyCronSecret
export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  const db = renderDb();
  if (!db) return NextResponse.json({ error: "Supabase service role not configured" }, { status: 500 });
  const body = (await req.json().catch(() => ({}))) as { jobId?: string; worker?: string; error?: string };
  if (!isUuid(body.jobId) || typeof body.worker !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const { data: job } = await db
    .from("video_jobs")
    .select("id,user_id,credit_ref,credits_charged,render_attempts,status,locked_by")
    .eq("id", body.jobId)
    .maybeSingle();
  if (!job || job.status !== "rendering" || job.locked_by !== body.worker) {
    return NextResponse.json({ error: "not_owner_or_not_rendering" }, { status: 409 });
  }
  const reason = `render_failed: ${String(body.error ?? "unknown").slice(0, 200)}`;
  if (job.render_attempts >= MAX_RENDER_ATTEMPTS) {
    await failAndRefund(db, job, reason);
    return NextResponse.json({ ok: true, final: true });
  }
  // Release the lease so the next runner pass retries it.
  await db.from("video_jobs").update({ locked_by: null, locked_until: null, last_error: reason.slice(0, 300) }).eq("id", job.id);
  return NextResponse.json({ ok: true, final: false });
}
