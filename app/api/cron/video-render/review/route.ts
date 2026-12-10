import { NextRequest, NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/security/cron";
import { isUuid, renderDb } from "@/lib/video-studio/render-api";
import { buildReviewPrompt, parseReview } from "@/lib/video-studio/quality-review";

// Auth type: (b) cron secret via verifyCronSecret
// Called by the render runner after a video is ready. It sends a contact sheet of the frames to Claude and
// saves the verdict in the job's plan. It only reports: it never changes or blocks a video. Best effort.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  if (process.env.VIDEO_REVIEW_DISABLED === "1") return NextResponse.json({ ok: true, skipped: "disabled" });
  const db = renderDb();
  if (!db) return NextResponse.json({ error: "Supabase service role not configured" }, { status: 500 });
  const body = (await req.json().catch(() => ({}))) as { jobId?: string; sheet?: string; durationSec?: number };
  if (!isUuid(body.jobId) || typeof body.sheet !== "string" || body.sheet.length > 900_000 || !(Number(body.durationSec) > 0)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const key = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!key) return NextResponse.json({ ok: true, skipped: "no_key" });

  const { data: job } = await db.from("video_jobs").select("id,status,plan").eq("id", body.jobId).maybeSingle();
  if (!job || job.status !== "ready") return NextResponse.json({ error: "not_ready" }, { status: 409 });
  const plan = (job.plan ?? {}) as { facts?: Array<{ kind?: string; value?: string }> };
  const business = plan.facts?.find((f) => f.kind === "name")?.value || "the business";

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENROUTER_DIRECTOR_MODEL?.trim() || "anthropic/claude-sonnet-5.5",
      max_tokens: 9000, reasoning: { effort: "low" },
      messages: [{ role: "user", content: [
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${body.sheet}` } },
        { type: "text", text: buildReviewPrompt(business, Number(body.durationSec)) },
      ] }],
    }),
  }).catch(() => null);
  if (!res?.ok) return NextResponse.json({ ok: false, error: `review_model_${res?.status ?? "network"}` });
  const j = (await res.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string | null } }> };
  let review;
  try { review = parseReview(j.choices?.[0]?.message?.content ?? ""); } catch { return NextResponse.json({ ok: false, error: "review_unreadable" }); }

  const { error } = await db.from("video_jobs").update({ plan: { ...(job.plan as object), review } }).eq("id", body.jobId).eq("status", "ready");
  if (error) return NextResponse.json({ ok: false, error: "save_failed" });
  return NextResponse.json({ ok: true, verdict: review.verdict, score: review.score });
}
