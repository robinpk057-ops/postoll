import "server-only";

import { createServiceRoleClient } from "@/lib/security/guards";
import { checkBudget, dailyCaps, type BudgetDecision } from "@/lib/video-studio/budget";

/**
 * Cost log (Phase 1, slice 2) on the existing generation_costs table.
 * Flow: reserveSpend() writes an estimate row, then settleSpend() records what
 * the provider actually billed. Rows count toward caps at the larger of the
 * two numbers, so an in-flight call is never invisible to the guard.
 */

type Row = { estimated_cost_usd: number | string; actual_cost_usd: number | string };

const rowUsd = (r: Row): number =>
  Math.max(Number(r.estimated_cost_usd) || 0, Number(r.actual_cost_usd) || 0);

function startOfUtcDay(): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

export interface SpendTarget {
  userId: string;
  videoId: string;
  jobId?: string | null;
  provider: string;
  model: string;
  estimatedCostUsd: number;
  videoCapUsd: number;
}

export async function reserveSpend(
  t: SpendTarget,
): Promise<{ decision: BudgetDecision; rowId?: string }> {
  const db = createServiceRoleClient();
  if (!db) {
    return {
      decision: { ok: false, reason: "invalid_cost", message: "Spend database is not configured; call blocked." },
    };
  }
  const since = startOfUtcDay();

  const [video, user, global] = await Promise.all([
    db.from("generation_costs").select("estimated_cost_usd, actual_cost_usd").eq("video_id", t.videoId),
    db.from("generation_costs").select("estimated_cost_usd, actual_cost_usd").eq("user_id", t.userId).gte("created_at", since),
    db.from("generation_costs").select("estimated_cost_usd, actual_cost_usd").gte("created_at", since),
  ]);
  if (video.error || user.error || global.error) {
    // Fail closed: if spend cannot be read, do not spend.
    return {
      decision: { ok: false, reason: "invalid_cost", message: "Could not read current spend; call blocked." },
    };
  }

  const sum = (rows: Row[] | null): number => (rows ?? []).reduce((a, r) => a + rowUsd(r), 0);
  const caps = dailyCaps();
  const decision = checkBudget({
    nextCostUsd: t.estimatedCostUsd,
    videoSpentUsd: sum(video.data as Row[] | null),
    videoCapUsd: t.videoCapUsd,
    userDaySpentUsd: sum(user.data as Row[] | null),
    userDayCapUsd: caps.userDayCapUsd,
    globalDaySpentUsd: sum(global.data as Row[] | null),
    globalDayCapUsd: caps.globalDayCapUsd,
  });
  if (!decision.ok) return { decision };

  const { data, error } = await db
    .from("generation_costs")
    .insert({
      user_id: t.userId,
      video_id: t.videoId,
      job_id: t.jobId ?? null,
      provider: t.provider,
      model: t.model,
      estimated_cost_usd: t.estimatedCostUsd,
      actual_cost_usd: 0,
      max_video_cost_usd: t.videoCapUsd,
    })
    .select("id")
    .single();
  if (error || !data) {
    return {
      decision: { ok: false, reason: "invalid_cost", message: "Could not record the spend reservation." },
    };
  }
  return { decision, rowId: data.id as string };
}

/** Record the billed amount. Pass 0 when the provider failed and charged nothing. */
export async function settleSpend(rowId: string, actualCostUsd: number): Promise<void> {
  const db = createServiceRoleClient();
  if (!db) throw new Error("Spend database is not configured.");
  await db
    .from("generation_costs")
    .update({ actual_cost_usd: Math.max(0, Number(actualCostUsd) || 0) })
    .eq("id", rowId);
}
