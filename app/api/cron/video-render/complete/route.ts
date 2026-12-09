import { NextRequest, NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/security/cron";
import { RENDER_BUCKET, finalPath, isUuid, renderDb } from "@/lib/video-studio/render-api";

// Auth type: (b) cron secret via verifyCronSecret
export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  const db = renderDb();
  if (!db) return NextResponse.json({ error: "Supabase service role not configured" }, { status: 500 });
  const body = (await req.json().catch(() => ({}))) as { jobId?: string; worker?: string };
  if (!isUuid(body.jobId) || typeof body.worker !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const { data: pub } = db.storage.from(RENDER_BUCKET).getPublicUrl(finalPath(body.jobId));
  const { data, error } = await db
    .from("video_jobs")
    .update({ status: "ready", output_url: pub.publicUrl, locked_by: null, locked_until: null, last_error: null })
    .eq("id", body.jobId)
    .eq("status", "rendering")
    .eq("locked_by", body.worker)
    .select("id");
  if (error) return NextResponse.json({ error: "update_failed" }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "not_owner_or_not_rendering" }, { status: 409 });
  return NextResponse.json({ ok: true, output_url: pub.publicUrl });
}
