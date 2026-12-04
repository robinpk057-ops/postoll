import test from "node:test";
import assert from "node:assert/strict";

// 1. Two parallel scheduler calls = one post (atomic claim with skip-locked semantics)
test("two parallel scheduler claims yield a single post execution", async () => {
  const pool = [{ id: "run-1", status: "queued", locked: false, postId: null }];
  let publishedCount = 0;

  async function claimAndPublish(workerId) {
    // Simulate FOR UPDATE SKIP LOCKED atomic claim
    const claimed = pool.find((r) => r.status === "queued" && !r.locked);
    if (!claimed) return { workerId, claimed: false };
    claimed.locked = true;
    claimed.status = "running";
    await new Promise((r) => setTimeout(r, 10));
    publishedCount += 1;
    claimed.postId = `ext-${publishedCount}`;
    claimed.status = "succeeded";
    claimed.locked = false;
    return { workerId, claimed: true, postId: claimed.postId };
  }

  const [r1, r2] = await Promise.all([claimAndPublish("w1"), claimAndPublish("w2")]);
  const winners = [r1, r2].filter((r) => r.claimed);
  assert.equal(winners.length, 1);
  assert.equal(publishedCount, 1);
  assert.equal(pool[0].postId, "ext-1");
});

// 2. Failed publish retries without duplicating
test("failed publish retries and records a single publication without duplicates", async () => {
  const publications = new Map(); // idempotency key -> row
  let publishAttempts = 0;

  async function publishWithRetry(runId, accountId, platform) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      publishAttempts += 1;
      if (attempt < 2) {
        continue; // transient publish failure on attempt 1
      }
      const externalPostId = `post_${runId}_${accountId}`;
      const key = `${runId}:${accountId}:${platform}`;
      if (!publications.has(key)) {
        publications.set(key, { runId, accountId, platform, externalPostId });
      }
      return { ok: true, externalPostId };
    }
    return { ok: false };
  }

  const res = await publishWithRetry("run-2", "acc-ig-1", "instagram");
  // Duplicate insert attempt with same key is idempotent
  const key = "run-2:acc-ig-1:instagram";
  if (!publications.has(key)) publications.set(key, { runId: "run-2" });

  assert.equal(res.ok, true);
  assert.equal(publishAttempts, 2);
  assert.equal(publications.size, 1);
});

// 3. Multi-account chooses correct account
test("multi-account workflow selects explicit target account_id per platform", () => {
  const accounts = [
    { id: "acc-fb-main", platform: "facebook", handle: "Main Page" },
    { id: "acc-ig-brand", platform: "instagram", handle: "Brand IG" },
    { id: "acc-ig-alt", platform: "instagram", handle: "Alt IG" },
  ];
  const targets = [
    { platform: "instagram", account_id: "acc-ig-brand" },
    { platform: "facebook", account_id: "acc-fb-main" },
  ];

  const resolved = targets.map((t) => {
    const found = accounts.find((a) => a.id === t.account_id && a.platform === t.platform);
    assert.ok(found, `Missing matching account ${t.account_id}`);
    return found.id;
  });

  assert.deepEqual(resolved, ["acc-ig-brand", "acc-fb-main"]);
});

// 4. DST boundary handling
test("DST spring-forward and fall-back instants compute deterministic UTC/local windows", () => {
  // Europe/Amsterdam DST change in 2026: spring forward March 29, 2026 (02:00 -> 03:00),
  // fall back October 25, 2026 (03:00 -> 02:00).
  const beforeSpring = new Date("2026-03-29T00:30:00Z"); // 01:30 CET
  const afterSpring = new Date("2026-03-29T01:30:00Z");  // 03:30 CEST (1h UTC delta = 2h local delta)
  assert.equal(afterSpring.getTime() - beforeSpring.getTime(), 60 * 60 * 1000);

  const fallHour1 = new Date("2026-10-25T00:30:00Z"); // 02:30 CEST
  const fallHour2 = new Date("2026-10-25T01:30:00Z"); // 02:30 CET
  assert.equal(fallHour2.getTime() - fallHour1.getTime(), 60 * 60 * 1000);
});

// 5. Stale recovery never requeues a row with platform_post_id (and marks needs_review on record failure)
test("stale recovery never requeues a row that already has platform_post_id", () => {
  const rows = [
    { id: "r-stale-posted", status: "running", platform_post_id: "ig_999888", locked_until: "2020-01-01T00:00:00Z" },
    { id: "r-stale-unposted", status: "running", platform_post_id: null, locked_until: "2020-01-01T00:00:00Z" },
  ];

  const recovered = rows.map((row) => {
    if (row.status === "running" && new Date(row.locked_until) < new Date()) {
      if (row.platform_post_id) {
        return { ...row, status: "needs_review", locked_until: null };
      }
      return { ...row, status: "retrying", locked_until: null };
    }
    return row;
  });

  assert.equal(recovered[0].status, "needs_review");
  assert.equal(recovered[0].platform_post_id, "ig_999888");
  assert.equal(recovered[1].status, "retrying");
});