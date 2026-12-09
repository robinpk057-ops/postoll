import { NextRequest, NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/security/cron";
import { RENDER_BUCKET, failAndRefund, finalPath, renderDb } from "@/lib/video-studio/render-api";

// Auth type: (b) cron secret via verifyCronSecret
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  const db = renderDb();
  if (!db) return NextResponse.json({ error: "Supabase service role not configured" }, { status: 500 });

  const worker = `render-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await db.rpc("claim_render_job", { p_worker: worker, p_lease_seconds: 900 });
  if (error) return NextResponse.json({ error: "claim_failed" }, { status: 500 });
  const job = ((data ?? []) as Array<Record<string, unknown>>)[0] as
    | { id: string; user_id: string; credit_ref: string | null; credits_charged: number; deadline_at: string; plan?: { edit?: unknown } | null }
    | undefined;
  if (!job) return NextResponse.json({ job: null });

  if (Date.now() > new Date(job.deadline_at).getTime()) {
    await failAndRefund(db, job, "render_deadline_passed");
    return NextResponse.json({ job: null, expired: job.id });
  }
  if (!job.plan?.edit) {
    await failAndRefund(db, job, "render_missing_edit_plan");
    return NextResponse.json({ job: null, expired: job.id });
  }

  const path = finalPath(job.id);
  const { data: signed, error: signErr } = await db.storage.from(RENDER_BUCKET).createSignedUploadUrl(path, { upsert: true });
  if (signErr || !signed) {
    await db.from("video_jobs").update({ locked_by: null, locked_until: null, last_error: "sign_upload_failed" }).eq("id", job.id);
    return NextResponse.json({ error: "sign_upload_failed" }, { status: 500 });
  }
  return NextResponse.json({ job: { id: job.id, worker, edit: job.plan.edit }, upload: { signedUrl: signed.signedUrl, path } });
}
