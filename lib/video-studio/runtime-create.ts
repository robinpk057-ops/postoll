import "server-only";
import { randomUUID } from "node:crypto";
import { createServiceRoleClient } from "@/lib/security/guards";
import { checkAndDeductCredits, refundCredits } from "@/lib/billing/credits";
import { createScriptWriter } from "./script-writer";
import type { CreateJobDeps, CreateJobInput } from "./create-job";
import type { BrandAsset } from "./brand-kit";
import { lockFacts } from "./locked-facts";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

function db() {
  const c = createServiceRoleClient();
  if (!c) throw new Error("Supabase service role is not configured");
  return c;
}

async function chat(p: { system: string; user: string }): Promise<string> {
  const key = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  const model = process.env.OPENROUTER_PLAN_MODEL?.trim() || "google/gemini-2.5-flash-lite";
  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      messages: [{ role: "system", content: p.system }, { role: "user", content: p.user }],
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }> };
  const text = json.choices?.[0]?.message?.content;
  if (!res.ok || typeof text !== "string") throw new Error(`script_model_${res.status}`);
  return text;
}

/** Loads a brand kit the user owns, with its photos. Null if it is not theirs or does not exist. */
export async function loadBrandKit(userId: string, kitId: string): Promise<CreateJobInput["brand"] | null> {
  const client = db();
  const { data: kit } = await client
    .from("brand_kits").select("id,category,accent_hex,facts").eq("id", kitId).eq("user_id", userId).maybeSingle();
  if (!kit) return null;
  const { data: assets } = await client
    .from("brand_assets").select("id,kind,label,url,times_used,last_used_at").eq("kit_id", kitId);
  const rawFacts = Array.isArray(kit.facts) ? (kit.facts as Array<{ kind?: string; value?: string }>) : [];
  const kinds = ["name", "address", "phone", "price", "offer", "dish", "other"] as const;
  const facts = lockFacts(
    rawFacts
      .filter((f) => typeof f?.value === "string" && kinds.includes(f.kind as (typeof kinds)[number]))
      .map((f) => ({ kind: f.kind as (typeof kinds)[number], value: f.value as string })),
  );
  return { facts, category: String(kit.category || "default"), accentHex: (kit.accent_hex as string | null) ?? null, assets: (assets ?? []) as BrandAsset[] };
}

/** Real dependencies for createVideoJob. */
export function createJobDeps(): CreateJobDeps {
  return {
    planDeps: { writeScript: createScriptWriter(chat) },
    newId: () => randomUUID().slice(0, 8),

    async findJobByKey(userId, key) {
      const { data } = await db().from("video_jobs").select("id").eq("user_id", userId).eq("idempotency_key", key).maybeSingle();
      return data ? { id: data.id as string } : null;
    },

    async charge({ userId, credits, ref }) {
      const r = await checkAndDeductCredits({ userId, cost: credits, endpoint: "video-studio", ref });
      if (r.ok) return { ok: true };
      const body = (await r.response.json().catch(() => ({}))) as { creditsAvailable?: number };
      return { ok: false, available: Number(body.creditsAvailable ?? 0) };
    },

    async refund({ userId, credits, ref }) {
      await refundCredits({ userId, amount: credits, endpoint: "video-studio", debitRef: ref, refundRef: `refund:${ref}`, reason: "video_job_not_saved" });
    },

    async markAssetsUsed(assetIds) {
      const client = db();
      const now = new Date().toISOString();
      for (const id of assetIds) {
        const { data } = await client.from("brand_assets").select("times_used").eq("id", id).maybeSingle();
        await client.from("brand_assets").update({ times_used: Number(data?.times_used ?? 0) + 1, last_used_at: now }).eq("id", id);
      }
    },

    async insertJob(job, shots) {
      const client = db();
      const { data, error } = await client.from("video_jobs").insert(job).select("id").single();
      if (error) {
        if (error.code === "23505") return "duplicate";
        throw new Error(`insert_job: ${error.message}`);
      }
      const rows = shots.map((s) => ({ ...s, job_id: data.id }));
      const { error: shotErr } = await client.from("video_shots").insert(rows);
      if (shotErr) {
        // Never leave a job without its shots: remove it, then let the caller refund.
        await client.from("video_jobs").delete().eq("id", data.id);
        throw new Error(`insert_shots: ${shotErr.message}`);
      }
      return { id: data.id as string };
    },
  };
}
