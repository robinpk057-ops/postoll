/**
 * Video worker core (Phase 1, step 5). Each run ADVANCES a job a little and
 * returns, so it fits short serverless limits: submit shots to the provider,
 * then on later runs poll them. Everything outside the logic (database,
 * provider, storage, spend, refunds) is injected, so it is fully testable.
 *
 * Safety rules built in:
 *  - A shot is submitted at most once per attempt; its provider id is saved
 *    right after submit so a crash never double-submits.
 *  - Every submit passes the budget guard first; the reservation is settled
 *    with the provider's billed amount (0 if it failed).
 *  - At most MAX_SHOT_ATTEMPTS tries per shot, and none after the QC deadline.
 *  - A failed job refunds its credits once.
 */
import { buildVideoPayload, estimateClipCostUsd, getVideoModel, modelsForTier } from "./models";
import { canTransition, deadlineAction, type JobStatus, type ShotStatus } from "./job-states";
import { buildBasicEditPlan, type JobPlanExtras } from "./basic-plan";

export const MAX_SHOT_ATTEMPTS = 2;

export interface WorkerJob {
  id: string;
  user_id: string;
  tier: "standard" | "premium";
  status: JobStatus;
  scheduled_for: string;
  start_at: string;
  qc_deadline_at: string;
  deadline_at: string;
  cost_cap_usd: number | string;
  credit_ref: string | null;
  credits_charged: number;
  total_seconds?: number;
  plan?: (JobPlanExtras & { edit?: unknown }) | null;
}

export interface WorkerShot {
  id: string;
  job_id: string;
  idx: number;
  status: ShotStatus;
  shot_type: "video" | "image_motion" | "stock" | "text_card";
  model: string | null;
  prompt: string;
  seconds: number;
  first_frame_url: string | null;
  provider_job_id: string | null;
  spend_row_id: string | null;
  output_url: string | null;
  attempts: number;
}

export type ProviderPoll =
  | { state: "pending" }
  | { state: "done"; contentUrl: string; costUsd: number }
  | { state: "failed"; error: string; costUsd?: number };

export interface WorkerDeps {
  now: () => Date;
  listShots(jobId: string): Promise<WorkerShot[]>;
  updateShot(id: string, patch: Partial<WorkerShot> & { last_error?: string | null; cost_usd?: number }): Promise<void>;
  updateJob(id: string, patch: Record<string, unknown>): Promise<void>;
  createClip(payload: Record<string, unknown>): Promise<{ providerJobId: string }>;
  pollClip(providerJobId: string): Promise<ProviderPoll>;
  /** Copy the finished clip into our own storage (provider links expire in ~24 h). */
  persistClip(contentUrl: string, path: string): Promise<string>;
  reserveSpend(t: {
    userId: string; videoId: string; provider: string; model: string;
    estimatedCostUsd: number; videoCapUsd: number;
  }): Promise<{ ok: boolean; rowId?: string; message?: string }>;
  settleSpend(rowId: string, actualCostUsd: number): Promise<void>;
  refundJobCredits(job: WorkerJob, reason: string): Promise<void>;
  /** Generates an instrumental track and stores it. Optional: jobs without it simply have no music. */
  createMusic?(prompt: string, path: string): Promise<{ url: string; costUsd: number }>;
}

export const MUSIC_MODEL = "google/lyria-3-clip-preview";
export const MUSIC_ESTIMATE_USD = 0.04;

async function failJob(deps: WorkerDeps, job: WorkerJob, reason: string, fallback: boolean): Promise<string> {
  if (!canTransition(job.status, "failed")) return `job ${job.id}: cannot fail from ${job.status}`;
  await deps.updateJob(job.id, {
    status: "failed", last_error: reason.slice(0, 500), fallback_used: fallback,
    locked_by: null, locked_until: null,
  });
  await deps.refundJobCredits(job, reason);
  return `job ${job.id}: failed (${reason})`;
}

/**
 * One try at a background track per job. It never blocks or fails the video:
 * if the budget guard says no or the provider fails, the video simply has no music.
 */
async function maybeMakeMusic(deps: WorkerDeps, job: WorkerJob): Promise<void> {
  const plan = job.plan ?? {};
  if (!deps.createMusic || !plan.musicPrompt || plan.music || plan.musicTried) return;
  // Mark the try first, so a crash can never lead to a second paid request.
  job.plan = { ...plan, musicTried: true };
  await deps.updateJob(job.id, { plan: job.plan });
  const spend = await deps.reserveSpend({
    userId: job.user_id, videoId: job.id, provider: "openrouter", model: MUSIC_MODEL,
    estimatedCostUsd: MUSIC_ESTIMATE_USD, videoCapUsd: Number(job.cost_cap_usd),
  });
  if (!spend.ok) return;
  try {
    const made = await deps.createMusic(plan.musicPrompt, `video-studio/${job.id}/music.mp3`);
    if (spend.rowId) await deps.settleSpend(spend.rowId, made.costUsd);
    job.plan = { ...job.plan, music: { url: made.url } };
    await deps.updateJob(job.id, { plan: job.plan });
  } catch {
    if (spend.rowId) await deps.settleSpend(spend.rowId, 0);
  }
}

export async function advanceJob(deps: WorkerDeps, job: WorkerJob): Promise<string> {
  const now = deps.now();
  const schedule = {
    startAt: new Date(job.start_at), qcDeadlineAt: new Date(job.qc_deadline_at),
    deadlineAt: new Date(job.deadline_at), finalCheckAt: new Date(job.scheduled_for),
  };
  const action = deadlineAction(schedule, now, job.status);
  if (action === "use_fallback") return failJob(deps, job, "deadline_passed_use_fallback", true);
  const allowRetry = action === "continue";

  let status = job.status;
  if (status === "queued") {
    await deps.updateJob(job.id, { status: "generating" });
    status = "generating";
  }
  if (status === "qc") {
    // Placeholder QC: every video shot must have a stored clip. Automatic checks
    // (broken frames, drift, black frames) are added in a later step.
    const done = await deps.listShots(job.id);
    const plan = buildBasicEditPlan(done, { ...(job.plan ?? {}), seed: job.id, totalSeconds: job.total_seconds ?? done.reduce((a, x) => a + x.seconds, 0) });
    if (!plan) {
      // A shot lost its clip: send the job back to generation for that shot.
      for (const s of done) if (!s.output_url) await deps.updateShot(s.id, { status: "failed", last_error: "missing_clip_at_qc" });
      await deps.updateJob(job.id, { status: "generating", locked_by: null, locked_until: null });
      return `job ${job.id}: qc found a missing clip, back to generating`;
    }
    await deps.updateJob(job.id, { status: "rendering", plan: { ...(job.plan ?? {}), edit: plan }, locked_by: null, locked_until: null });
    return `job ${job.id}: qc passed, moved to rendering`;
  }
  if (status !== "generating") return `job ${job.id}: nothing for the generator in ${status}`;

  await maybeMakeMusic(deps, job);

  const shots = await deps.listShots(job.id);
  if (!shots.length) return failJob(deps, job, "no_shots", false);

  const capUsd = Number(job.cost_cap_usd);
  let pending = 0;

  for (const shot of shots) {
    if (shot.status === "done" || shot.status === "skipped") continue;
    // A photo shot needs no generation: the user's own photo is the clip, moved by the editor.
    if (shot.shot_type === "image_motion" && shot.first_frame_url) {
      await deps.updateShot(shot.id, { status: "done", output_url: shot.first_frame_url, cost_usd: 0, last_error: null });
      continue;
    }
    if (shot.shot_type !== "video") continue; // other shot types belong to later phases

    // A: already submitted -> poll it.
    if (shot.provider_job_id && shot.status === "generating") {
      const res = await deps.pollClip(shot.provider_job_id);
      if (res.state === "pending") { pending++; continue; }
      if (res.state === "done") {
        const url = await deps.persistClip(res.contentUrl, `video-studio/${job.id}/shot-${shot.idx}.mp4`);
        if (shot.spend_row_id) await deps.settleSpend(shot.spend_row_id, res.costUsd);
        await deps.updateShot(shot.id, { status: "done", output_url: url, cost_usd: res.costUsd, last_error: null });
        continue;
      }
      // failed at the provider
      if (shot.spend_row_id) await deps.settleSpend(shot.spend_row_id, res.costUsd ?? 0);
      await deps.updateShot(shot.id, {
        status: "failed", provider_job_id: null, spend_row_id: null, last_error: res.error.slice(0, 300),
      });
      shot.status = "failed"; shot.provider_job_id = null;
    }

    // B: needs (re)submitting.
    if (shot.attempts >= MAX_SHOT_ATTEMPTS || (shot.status === "failed" && !allowRetry)) {
      return failJob(deps, job, `shot_${shot.idx}_failed`, false);
    }

    const model = shot.model ?? modelsForTier(job.tier === "premium" ? "premium" : "default")[0].id;
    const spec = getVideoModel(model);
    const estimate = estimateClipCostUsd(model, shot.seconds);
    const reserved = await deps.reserveSpend({
      userId: job.user_id, videoId: job.id, provider: "openrouter", model: spec.id,
      estimatedCostUsd: estimate, videoCapUsd: capUsd,
    });
    if (!reserved.ok) return failJob(deps, job, `budget_blocked: ${reserved.message ?? "cap reached"}`, false);

    try {
      const payload = buildVideoPayload({
        modelId: spec.id, prompt: shot.prompt, seconds: shot.seconds,
        generateAudio: false, firstFrameUrl: shot.first_frame_url ?? undefined,
      });
      const { providerJobId } = await deps.createClip(payload);
      await deps.updateShot(shot.id, {
        status: "generating", model: spec.id, provider_job_id: providerJobId,
        spend_row_id: reserved.rowId ?? null, attempts: shot.attempts + 1, last_error: null,
      });
      pending++;
    } catch (err) {
      if (reserved.rowId) await deps.settleSpend(reserved.rowId, 0);
      await deps.updateShot(shot.id, {
        status: "failed", attempts: shot.attempts + 1,
        last_error: (err instanceof Error ? err.message : "submit_failed").slice(0, 300),
      });
      pending++; // retried on a later run, up to the attempt limit
    }
  }

  if (pending === 0) {
    await deps.updateJob(job.id, { status: "qc", locked_by: null, locked_until: null });
    return `job ${job.id}: all video shots done, moved to qc`;
  }
  await deps.updateJob(job.id, { locked_by: null, locked_until: null });
  return `job ${job.id}: ${pending} shot(s) in progress`;
}
