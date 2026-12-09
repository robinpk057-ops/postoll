import { NextRequest, NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/security/cron";
import { createServiceRoleClient } from "@/lib/security/guards";
import { createWorkerDeps } from "@/lib/video-studio/runtime";
import { advanceJob, type WorkerJob } from "@/lib/video-studio/worker";

// Auth type: (b) cron secret via verifyCronSecret
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  }
  const db = createServiceRoleClient();
  if (!db) return NextResponse.json({ error: "Supabase service role not configured" }, { status: 500 });

  const worker = `video-worker-${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await db.rpc("claim_video_jobs", { p_worker: worker, p_limit: 3, p_lease_seconds: 300 });
  if (error) return NextResponse.json({ error: "claim_failed" }, { status: 500 });

  const deps = createWorkerDeps();
  const results: string[] = [];
  for (const job of (data ?? []) as WorkerJob[]) {
    try {
      results.push(await advanceJob(deps, job));
    } catch (err) {
      // One bad job never stops the others; its lease expires and it is retried.
      results.push(`job ${job.id}: error ${err instanceof Error ? err.message.slice(0, 120) : "unknown"}`);
    }
  }
  return NextResponse.json({ claimed: results.length, results });
}
