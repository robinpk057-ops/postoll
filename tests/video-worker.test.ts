import { describe, expect, it } from "vitest";
import { advanceJob, type ProviderPoll, type WorkerDeps, type WorkerJob, type WorkerShot } from "../lib/video-studio/worker";

function shot(idx: number, extra: Partial<WorkerShot> = {}): WorkerShot {
  return {
    id: `s${idx}`, job_id: "j1", idx, status: "pending", shot_type: "video", model: null,
    prompt: "Macro shot of tiny workers building a wooden stair on a giant strawberry",
    seconds: 5, first_frame_url: null, provider_job_id: null, spend_row_id: null, output_url: null, attempts: 0,
    ...extra,
  };
}

const job: WorkerJob = {
  id: "j1", user_id: "u1", tier: "standard", status: "queued",
  scheduled_for: "2026-12-10T18:00:00Z", start_at: "2026-12-10T12:00:00Z",
  qc_deadline_at: "2026-12-10T14:00:00Z", deadline_at: "2026-12-10T16:00:00Z",
  cost_cap_usd: 2.5, credit_ref: "ref1", credits_charged: 10,
};

function setup(shots: WorkerShot[], opts: { poll?: ProviderPoll; reserveOk?: boolean; now?: string; createFails?: boolean } = {}) {
  const log: string[] = [];
  const state = { shots, job: { ...job } as Record<string, unknown> };
  const deps: WorkerDeps = {
    now: () => new Date(opts.now ?? "2026-12-10T12:30:00Z"),
    listShots: async () => state.shots,
    updateShot: async (id, patch) => { log.push(`shot ${id} ${JSON.stringify(patch)}`); Object.assign(state.shots.find((s) => s.id === id)!, patch); },
    updateJob: async (_id, patch) => { log.push(`job ${JSON.stringify(patch)}`); Object.assign(state.job, patch); },
    createClip: async (p) => { if (opts.createFails) throw new Error("boom"); log.push(`create ${p.model} ${p.duration}`); return { providerJobId: "p1" }; },
    pollClip: async () => opts.poll ?? { state: "pending" },
    persistClip: async (_u, path) => `https://store/${path}`,
    reserveSpend: async () => (opts.reserveOk === false ? { ok: false, message: "over cap" } : { ok: true, rowId: "r1" }),
    settleSpend: async (id, usd) => { log.push(`settle ${id} ${usd}`); },
    refundJobCredits: async (_j, reason) => { log.push(`refund ${reason}`); },
  };
  return { deps, log, state };
}

describe("video worker", () => {
  it("submits pending video shots with the default model and saves the provider id", async () => {
    const { deps, log, state } = setup([shot(0), shot(1)]);
    const msg = await advanceJob(deps, job);
    expect(msg).toContain("2 shot(s) in progress");
    expect(log.filter((l) => l.startsWith("create bytedance/seedance-2.0-mini 5"))).toHaveLength(2);
    expect(state.shots[0].provider_job_id).toBe("p1");
    expect(state.shots[0].attempts).toBe(1);
  });

  it("does not resubmit a shot that is already generating, and polls it", async () => {
    const { deps, log } = setup([shot(0, { status: "generating", provider_job_id: "p1", spend_row_id: "r1", attempts: 1 })]);
    await advanceJob({ ...deps }, { ...job, status: "generating" });
    expect(log.some((l) => l.startsWith("create"))).toBe(false);
  });

  it("stores a finished clip, settles billed cost and moves the job to qc", async () => {
    const { deps, log, state } = setup(
      [shot(0, { status: "generating", provider_job_id: "p1", spend_row_id: "r1", attempts: 1 })],
      { poll: { state: "done", contentUrl: "https://openrouter/x", costUsd: 0.38 } },
    );
    const msg = await advanceJob(deps, { ...job, status: "generating" });
    expect(msg).toContain("moved to qc");
    expect(log).toContain("settle r1 0.38");
    expect(state.shots[0].status).toBe("done");
    expect(state.shots[0].output_url).toBe("https://store/video-studio/j1/shot-0.mp4");
  });

  it("settles zero and retries once when the provider fails a shot", async () => {
    const { deps, log, state } = setup(
      [shot(0, { status: "generating", provider_job_id: "p1", spend_row_id: "r1", attempts: 1 })],
      { poll: { state: "failed", error: "provider error" } },
    );
    await advanceJob(deps, { ...job, status: "generating" });
    expect(log).toContain("settle r1 0");
    expect(state.shots[0].attempts).toBe(2); // resubmitted once
    expect(log.some((l) => l.startsWith("create"))).toBe(true);
  });

  it("fails the job and refunds once the attempt limit is reached", async () => {
    const { deps, log } = setup([shot(0, { status: "failed", attempts: 2 })]);
    const msg = await advanceJob(deps, { ...job, status: "generating" });
    expect(msg).toContain("failed");
    expect(log.some((l) => l.startsWith("refund"))).toBe(true);
  });

  it("stops and refunds when the budget guard blocks a submit", async () => {
    const { deps, log } = setup([shot(0)], { reserveOk: false });
    const msg = await advanceJob(deps, job);
    expect(msg).toContain("budget_blocked");
    expect(log.some((l) => l.startsWith("create"))).toBe(false);
    expect(log.some((l) => l.startsWith("refund"))).toBe(true);
  });

  it("uses the fallback after the hard deadline", async () => {
    const { deps, log } = setup([shot(0)], { now: "2026-12-10T16:30:00Z" });
    const msg = await advanceJob(deps, { ...job, status: "generating" });
    expect(msg).toContain("deadline_passed_use_fallback");
    expect(log.some((l) => l.includes('"fallback_used":true'))).toBe(true);
  });

  it("does not retry failed shots after the QC deadline", async () => {
    const { deps } = setup([shot(0, { status: "failed", attempts: 1 })], { now: "2026-12-10T14:30:00Z" });
    const msg = await advanceJob(deps, { ...job, status: "generating" });
    expect(msg).toContain("shot_0_failed");
  });

  it("settles zero if submitting to the provider throws", async () => {
    const { deps, log } = setup([shot(0)], { createFails: true });
    await advanceJob(deps, job);
    expect(log).toContain("settle r1 0");
  });
});

describe("video worker qc step", () => {
  it("builds the edit plan and moves to rendering when every clip is stored", async () => {
    const { deps, state } = setup([
      shot(0, { status: "done", output_url: "https://store/a.mp4" }),
      shot(1, { status: "done", output_url: "https://store/b.mp4" }),
    ]);
    const msg = await advanceJob(deps, { ...job, status: "qc" });
    expect(msg).toContain("moved to rendering");
    expect(state.job.status).toBe("rendering");
    const edit = (state.job.plan as { edit: { clips: unknown[] } }).edit;
    expect(edit.clips.length).toBeGreaterThanOrEqual(2);
  });
  it("sends the job back to generating if a clip is missing", async () => {
    const { deps, state } = setup([shot(0, { status: "done", output_url: "https://store/a.mp4" }), shot(1, { status: "done", output_url: null })]);
    const msg = await advanceJob(deps, { ...job, status: "qc" });
    expect(msg).toContain("missing clip");
    expect(state.job.status).toBe("generating");
  });
});

describe("video worker music", () => {
  const withMusic = { ...job, status: "generating" as const, plan: { musicPrompt: "Instrumental, warm" } };
  it("makes one background track, settles its cost and saves it in the plan", async () => {
    const { deps, log, state } = setup([shot(0)]);
    deps.createMusic = async (_p, path) => ({ url: `https://store/${path}`, costUsd: 0.04 });
    await advanceJob(deps, { ...withMusic });
    expect((state.job.plan as { music?: { url: string } }).music?.url).toBe("https://store/video-studio/j1/music.mp3");
    expect(log).toContain("settle r1 0.04");
  });
  it("does not ask for a second track once one was tried", async () => {
    const { deps } = setup([shot(0)]);
    let calls = 0;
    deps.createMusic = async () => { calls++; return { url: "u", costUsd: 0.04 }; };
    await advanceJob(deps, { ...withMusic, plan: { musicPrompt: "x", musicTried: true } });
    expect(calls).toBe(0);
  });
  it("carries on without music, and settles zero, if the provider fails", async () => {
    const { deps, log } = setup([shot(0)]);
    deps.createMusic = async () => { throw new Error("music_500"); };
    const msg = await advanceJob(deps, { ...withMusic });
    expect(log).toContain("settle r1 0");
    expect(msg).toContain("in progress");
  });
  it("skips music when the budget guard says no", async () => {
    const { deps } = setup([shot(0)], { reserveOk: false });
    let calls = 0;
    deps.createMusic = async () => { calls++; return { url: "u", costUsd: 0.04 }; };
    await advanceJob(deps, { ...withMusic });
    expect(calls).toBe(0);
  });
});
