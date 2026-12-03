import "server-only";

import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/security/guards";

export const CREDIT_COSTS = {
  caption: 1,
  storyboard: 2,
  image: 3,
  stillScene: 3,
  voiceover: 2,
  heroClip: 12,
  videoClip8s: 12,
} as const;

export function estimateGeminiTextCostUsd(params: {
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}): number {
  const inTok = Math.max(0, Number(params.inputTokens ?? 0));
  const outTok = Math.max(0, Number(params.outputTokens ?? 0));
  const m = params.model.toLowerCase();

  let inRate = 0.30;
  let outRate = 2.50;
  if (m.includes("pro")) {
    inRate = 1.25;
    outRate = 10.0;
  } else if (m.includes("flash") && !m.includes("lite")) {
    inRate = 0.30;
    outRate = 2.50;
  } else if (m.includes("lite")) {
    inRate = 0.10;
    outRate = 0.40;
  }

  return Number(((inTok * inRate + outTok * outRate) / 1_000_000).toFixed(6));
}

export async function checkAndDeductCredits(params: {
  userId: string;
  cost: number;
  endpoint: string;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  metadata?: Record<string, unknown>;
}): Promise<
  | { ok: true; remainingCredits: number }
  | { ok: false; response: NextResponse }
> {
  const cost = Math.max(1, Math.round(params.cost));
  const adminDb = createServiceRoleClient();
  if (!adminDb) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Database service unavailable for credit verification." },
        { status: 500 }
      ),
    };
  }

  const { data: prof, error: profErr } = await adminDb
    .from("profiles")
    .select("credits")
    .eq("id", params.userId)
    .single();

  if (profErr || !prof) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unable to verify user credit balance." },
        { status: 500 }
      ),
    };
  }

  const currentCredits = Number(prof.credits ?? 0);
  if (!Number.isFinite(currentCredits) || currentCredits < cost) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Insufficient AI credits (${currentCredits} available, ${cost} required). Please upgrade your plan or add credits.`,
          creditsAvailable: Number.isFinite(currentCredits) ? currentCredits : 0,
          creditsRequired: cost,
        },
        { status: 402 }
      ),
    };
  }

  const nextCredits = Math.max(0, currentCredits - cost);
  const { data: updated, error: updErr } = await adminDb
    .from("profiles")
    .update({ credits: nextCredits })
    .eq("id", params.userId)
    .gte("credits", cost)
    .select("credits")
    .single();

  if (updErr || !updated) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Insufficient AI credits or concurrent balance update conflict." },
        { status: 402 }
      ),
    };
  }

  try {
    await adminDb.from("api_usage_logs").insert({
      user_id: params.userId,
      provider: params.provider || "ai_studio",
      endpoint: params.endpoint,
      status: "success",
      credits_charged: cost,
      estimated_cost_usd: params.estimatedCostUsd ?? 0,
      ...(params.metadata ? { metadata: params.metadata } : {}),
    });
  } catch {
    // Non-blocking audit log insert
  }

  return { ok: true, remainingCredits: Number(updated.credits ?? nextCredits) };
}

export async function refundCredits(params: {
  userId: string;
  amount: number;
  endpoint: string;
  provider?: string;
  reason?: string;
}): Promise<void> {
  const amount = Math.max(1, Math.round(params.amount));
  const adminDb = createServiceRoleClient();
  if (!adminDb) return;

  const { data: prof } = await adminDb
    .from("profiles")
    .select("credits")
    .eq("id", params.userId)
    .maybeSingle();

  const currentCredits = Number(prof?.credits ?? 0);
  const restored = (Number.isFinite(currentCredits) ? currentCredits : 0) + amount;

  await adminDb
    .from("profiles")
    .update({ credits: restored })
    .eq("id", params.userId);

  try {
    await adminDb.from("api_usage_logs").insert({
      user_id: params.userId,
      provider: params.provider || "ai_studio",
      endpoint: `${params.endpoint}:refund`,
      status: "refunded",
      credits_charged: -amount,
      estimated_cost_usd: 0,
      metadata: params.reason ? { reason: params.reason.slice(0, 300) } : {},
    });
  } catch {
    // Non-blocking audit log insert
  }
}

export async function logApiCost(params: {
  userId: string;
  provider: string;
  endpoint: string;
  estimatedCostUsd: number;
  creditsCharged?: number;
  status?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const adminDb = createServiceRoleClient();
  if (!adminDb) return;
  try {
    await adminDb.from("api_usage_logs").insert({
      user_id: params.userId,
      provider: params.provider,
      endpoint: params.endpoint,
      status: params.status || "cost_recorded",
      credits_charged: params.creditsCharged ?? 0,
      estimated_cost_usd: params.estimatedCostUsd,
      ...(params.metadata ? { metadata: params.metadata } : {}),
    });
  } catch {
    // Non-blocking
  }
}
