const targetUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
if (process.env.ALLOW_PROD_DB_TESTS !== "1" && targetUrl && !/localhost|127\.0\.0\.1/.test(targetUrl)) {
  throw new Error("Refusing to run scheduler-phase3 test against non-local URL: " + targetUrl);
}
import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const TEST_URL = (process.env.TEST_SUPABASE_URL || "").trim();
const TEST_SERVICE_KEY = (process.env.TEST_SUPABASE_SERVICE_ROLE_KEY || "").trim();
const PROD_URL = (process.env.PRODUCTION_SUPABASE_URL || "").trim();

test("parallel claim_due_schedule_runs on isolated test DB claims only owned test rows and cleans up", {
  skip: !(TEST_URL && TEST_SERVICE_KEY) ? "Set TEST_SUPABASE_URL and TEST_SUPABASE_SERVICE_ROLE_KEY to run integration claim test" : false,
}, async () => {
  if (PROD_URL && TEST_URL.replace(/\/+$/, "") === PROD_URL.replace(/\/+$/, "")) {
    throw new Error("Refusing to run claim_due_schedule_runs integration test against PRODUCTION_SUPABASE_URL.");
  }

  const admin = createClient(TEST_URL, TEST_SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: slot } = await admin
    .from("workflow_schedule_slots")
    .select("id, workflow_id")
    .limit(1)
    .maybeSingle();

  assert.ok(slot?.id && slot?.workflow_id, "Test DB needs a workflow_schedule_slots row");

  const { data: runRow, error: insErr } = await admin
    .from("workflow_schedule_runs")
    .insert({
      schedule_slot_id: slot.id,
      workflow_id: slot.workflow_id,
      run_date: "2099-12-31",
      status: "queued",
      attempt_count: 0,
      locked_until: null,
      next_retry_at: null,
      error_message: "isolated-test-run",
    })
    .select("id")
    .single();

  assert.equal(insErr, null);
  assert.ok(runRow?.id);

  try {
    const calls = await Promise.all([
      admin.rpc("claim_due_schedule_runs", { p_batch_size: 10, p_lock_seconds: 60, p_run_ids: [runRow.id] }),
      admin.rpc("claim_due_schedule_runs", { p_batch_size: 10, p_lock_seconds: 60, p_run_ids: [runRow.id] }),
      admin.rpc("claim_due_schedule_runs", { p_batch_size: 10, p_lock_seconds: 60, p_run_ids: [runRow.id] }),
      admin.rpc("claim_due_schedule_runs", { p_batch_size: 10, p_lock_seconds: 60, p_run_ids: [runRow.id] }),
      admin.rpc("claim_due_schedule_runs", { p_batch_size: 10, p_lock_seconds: 60, p_run_ids: [runRow.id] }),
    ]);

    for (const c of calls) {
      assert.equal(c.error, null);
    }

    const winners = calls.flatMap((c) => (Array.isArray(c.data) ? c.data : [])).filter((r) => r.id === runRow.id);
    assert.equal(winners.length, 1);
  } finally {
    await admin.from("workflow_schedule_runs").delete().eq("id", runRow.id);
  }
});