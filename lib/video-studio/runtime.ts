import "server-only";

import { createServiceRoleClient } from "@/lib/security/guards";
import { refundCredits } from "@/lib/billing/credits";
import { reserveSpend, settleSpend } from "@/lib/video-studio/cost-log";
import type { ProviderPoll, WorkerDeps, WorkerJob } from "@/lib/video-studio/worker";

const BASE = "https://openrouter.ai/api/v1";
const BUCKET = "postoll-media";

function apiKey(): string {
  const k = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!k) throw new Error("OPENROUTER_API_KEY is not set");
  return k;
}

async function orFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json", ...(init?.headers || {}) },
  });
}

function db() {
  const client = createServiceRoleClient();
  if (!client) throw new Error("Supabase service role is not configured");
  return client;
}

/** Real dependencies for the worker core. Secrets are read here and never logged. */
export function createWorkerDeps(): WorkerDeps {
  return {
    now: () => new Date(),

    async listShots(jobId) {
      const { data, error } = await db().from("video_shots").select("*").eq("job_id", jobId).order("idx");
      if (error) throw new Error(`listShots: ${error.message}`);
      return (data ?? []) as never;
    },
    async updateShot(id, patch) {
      const { error } = await db().from("video_shots").update(patch).eq("id", id);
      if (error) throw new Error(`updateShot: ${error.message}`);
    },
    async updateJob(id, patch) {
      const { error } = await db().from("video_jobs").update(patch).eq("id", id);
      if (error) throw new Error(`updateJob: ${error.message}`);
    },

    async createClip(payload) {
      const res = await orFetch("/videos", { method: "POST", body: JSON.stringify(payload) });
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
      if (!res.ok || !json.id) {
        throw new Error(`provider_create_${res.status}: ${json.error?.message ?? "no job id"}`);
      }
      return { providerJobId: json.id };
    },

    async pollClip(providerJobId): Promise<ProviderPoll> {
      const res = await orFetch(`/videos/${encodeURIComponent(providerJobId)}`);
      const json = (await res.json().catch(() => ({}))) as {
        status?: string; error?: string; unsigned_urls?: string[]; usage?: { cost?: number };
      };
      if (!res.ok) return { state: "pending" }; // transient; try again next run
      const status = String(json.status || "").toLowerCase();
      if (["completed", "complete", "succeeded", "success"].includes(status)) {
        const url = json.unsigned_urls?.[0];
        if (!url) return { state: "failed", error: "completed_without_url", costUsd: json.usage?.cost ?? 0 };
        return { state: "done", contentUrl: url, costUsd: Number(json.usage?.cost ?? 0) };
      }
      if (["failed", "error", "cancelled", "canceled"].includes(status)) {
        return { state: "failed", error: String(json.error || "provider_failed"), costUsd: Number(json.usage?.cost ?? 0) };
      }
      return { state: "pending" };
    },

    async persistClip(contentUrl, path) {
      const res = await fetch(contentUrl, { headers: { Authorization: `Bearer ${apiKey()}` } });
      if (!res.ok) throw new Error(`download_${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const store = db().storage.from(BUCKET);
      const { error } = await store.upload(path, bytes, { contentType: "video/mp4", upsert: true });
      if (error) throw new Error(`storage_upload: ${error.message}`);
      return store.getPublicUrl(path).data.publicUrl;
    },

    async reserveSpend(t) {
      const r = await reserveSpend({
        userId: t.userId, videoId: t.videoId, provider: t.provider, model: t.model,
        estimatedCostUsd: t.estimatedCostUsd, videoCapUsd: t.videoCapUsd,
      });
      return r.decision.ok
        ? { ok: true, rowId: r.rowId }
        : { ok: false, message: r.decision.message };
    },
    settleSpend,

    async refundJobCredits(job: WorkerJob, reason: string) {
      if (!job.credit_ref || job.credits_charged <= 0) return;
      await refundCredits({
        userId: job.user_id, amount: job.credits_charged, endpoint: "video-studio",
        debitRef: job.credit_ref, refundRef: `refund:${job.credit_ref}`, reason,
      });
    },
  };
}
