import "server-only";
import { createServiceRoleClient } from "@/lib/security/guards";
import { refundCredits } from "@/lib/billing/credits";

export const RENDER_BUCKET = "postoll-media";
export const MAX_RENDER_ATTEMPTS = 3;

export function renderDb() {
  return createServiceRoleClient();
}

export function finalPath(jobId: string): string {
  return `video-studio/${jobId}/final.mp4`;
}

export const isUuid = (s: unknown): s is string =>
  typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

type JobRow = { id: string; user_id: string; credit_ref: string | null; credits_charged: number };

/** Ends a job that cannot finish: marks it failed (fallback), and returns the credits once. */
export async function failAndRefund(db: NonNullable<ReturnType<typeof renderDb>>, job: JobRow, reason: string) {
  await db
    .from("video_jobs")
    .update({ status: "failed", fallback_used: true, last_error: reason.slice(0, 300), locked_by: null, locked_until: null })
    .eq("id", job.id);
  if (job.credit_ref && job.credits_charged > 0) {
    await refundCredits({
      userId: job.user_id, amount: job.credits_charged, endpoint: "video-studio",
      debitRef: job.credit_ref, refundRef: `refund:${job.credit_ref}`, reason,
    });
  }
}
