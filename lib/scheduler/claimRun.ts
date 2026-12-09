import type { SupabaseClient } from "@supabase/supabase-js";

const LOCK_MINUTES = 10;
const MAX_ATTEMPTS = 3;

/**
 * Insert-first claim for one (slot, date). The UNIQUE(schedule_slot_id, run_date)
 * constraint guarantees only one worker wins. Returns the run id, or null if
 * another worker owns it / it already ran. Fails closed on any unexpected error.
 */
export async function claimSlotRun(
  supabase: SupabaseClient,
  slotId: string,
  workflowId: string,
  runDate: string
): Promise<string | null> {
  const lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from("workflow_schedule_runs")
    .insert({
      schedule_slot_id: slotId,
      workflow_id: workflowId,
      run_date: runDate,
      status: "running",
      attempt_count: 1,
      locked_until: lockedUntil,
    })
    .select("id")
    .single();

  if (!error && data?.id) return data.id as string;

  if (error?.code !== "23505") {
    console.error("claimSlotRun insert failed (failing closed):", error);
    return null;
  }

  // Row exists. Only a failed run with no platform post and attempts left may be retried.
  const { data: existing, error: readErr } = await supabase
    .from("workflow_schedule_runs")
    .select("id, status, attempt_count, platform_post_id")
    .eq("schedule_slot_id", slotId)
    .eq("run_date", runDate)
    .maybeSingle();

  if (readErr || !existing) return null;
  const attempts = Number(existing.attempt_count ?? 0);
  if (existing.status !== "failed" || existing.platform_post_id || attempts >= MAX_ATTEMPTS) {
    return null;
  }

  const { data: retried, error: updErr } = await supabase
    .from("workflow_schedule_runs")
    .update({
      status: "running",
      attempt_count: attempts + 1,
      locked_until: lockedUntil,
    })
    .eq("id", existing.id)
    .eq("status", "failed")
    .eq("attempt_count", attempts)
    .select("id")
    .maybeSingle();

  if (updErr || !retried?.id) return null;
  return retried.id as string;
}