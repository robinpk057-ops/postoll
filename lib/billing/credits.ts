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
    // Non-blocking audit log insert
  }
}

export async function grantCredits(params: {
  userId: string;
  amount: number;
  ref: string;
  reason: string;
  note?: string;
  jobId?: string | null;
}): Promise<{ ok: boolean; idempotent?: boolean; balanceAfter?: number; error?: string }> {
  const amount = Math.max(1, Math.round(params.amount));
  const adminDb = createServiceRoleClient();
  if (!adminDb) {
    return { ok: false, error: "Database service unavailable for credit grant." };
  }

  const { data, error } = await adminDb.rpc("credit_apply_delta", {
    p_user_id: params.userId,
    p_type: "credit",
    p_amount: amount,
    p_ref: params.ref,
    p_reason: params.reason,
    p_job_id: params.jobId ?? null,
    p_note: params.note ?? null,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.ok) {
    return {
      ok: false,
      idempotent: Boolean(row?.idempotent),
      balanceAfter: typeof row?.balance_after === "number" ? row.balance_after : undefined,
      error: row?.message || "Unable to grant credits",
    };
  }

  return {
    ok: true,
    idempotent: Boolean(row.idempotent),
    balanceAfter: Number(row.balance_after ?? 0),
  };
}

export async function checkAndDeductCredits(params: {
  userId: string;
  cost: number;
  endpoint: string;
  ref?: string;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  metadata?: Record<string, unknown>;
}): Promise<
  | { ok: true; remainingCredits: number; ref: string }
  | { ok: false; response: NextResponse }
> {
  const cost = Math.max(1, Math.round(params.cost));
  const ref =
    params.ref && params.ref.trim().length > 0
      ? params.ref.trim()
      : `debit:${params.userId}:${params.endpoint}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;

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

  const { data, error } = await adminDb.rpc("credit_apply_delta", {
    p_user_id: params.userId,
    p_type: "debit",
    p_amount: cost,
    p_ref: ref,
    p_reason: params.endpoint,
    p_job_id: null,
    p_note: params.metadata ? JSON.stringify(params.metadata).slice(0, 500) : null,
  });

  if (error) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unable to process credit deduction." },
        { status: 500 }
      ),
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.ok) {
    const available = typeof row?.balance_after === "number" ? row.balance_after : 0;
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Insufficient AI credits (${available} available, ${cost} required). Please upgrade your plan or add credits.`,
          creditsAvailable: available,
          creditsRequired: cost,
        },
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

  return { ok: true, remainingCredits: Number(row.balance_after ?? 0), ref };
}

export async function refundCredits(params: {
  userId: string;
  amount: number;
  endpoint: string;
  debitRef?: string;
  refundRef?: string;
  provider?: string;
  reason?: string;
}): Promise<void> {
  const amount = Math.max(1, Math.round(params.amount));
  const adminDb = createServiceRoleClient();
  if (!adminDb) return;

  const debitRef = params.debitRef?.trim() || `legacy:${params.userId}:${params.endpoint}`;
  const refundRef = params.refundRef?.trim() || `refund:${debitRef}`;

  const { data } = await adminDb.rpc("credit_refund_guarded", {
    p_user_id: params.userId,
    p_amount: amount,
    p_debit_ref: debitRef,
    p_refund_ref: refundRef,
    p_reason: params.reason || `${params.endpoint}:refund`,
    p_job_id: null,
    p_note: params.reason ? params.reason.slice(0, 300) : null,
  });

  const row = Array.isArray(data) ? data[0] : data;
  if (row?.ok) {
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
}

export async function withCredits<T>(
  userId: string,
  cost: number,
  ref: string,
  fn: () => Promise<T>,
  options?: { endpoint?: string; provider?: string; note?: string }
): Promise<
  | { ok: true; data: T; remainingCredits: number }
  | { ok: false; response: NextResponse }
> {
  const endpoint = options?.endpoint || "ai_route";
  const deducted = await checkAndDeductCredits({
    userId,
    cost,
    endpoint,
    ref,
    provider: options?.provider,
    metadata: options?.note ? { note: options.note } : undefined,
  });

  if (!deducted.ok) {
    return { ok: false, response: deducted.response };
  }

  try {
    const result = await fn();
    if (
      result &&
      typeof result === "object" &&
      "success" in result &&
      (result as { success?: unknown }).success === false
    ) {
      await refundCredits({
        userId,
        amount: cost,
        endpoint,
        debitRef: deducted.ref,
        refundRef: `refund:${deducted.ref}`,
        provider: options?.provider,
        reason: "Operation returned success: false",
      });
      return {
        ok: false,
        response: NextResponse.json(
          {
            error:
              "error" in result && typeof (result as { error?: unknown }).error === "string"
                ? (result as { error: string }).error
                : "Operation failed",
          },
          { status: 500 }
        ),
      };
    }

    return {
      ok: true,
      data: result,
      remainingCredits: deducted.remainingCredits,
    };
  } catch (err) {
    await refundCredits({
      userId,
      amount: cost,
      endpoint,
      debitRef: deducted.ref,
      refundRef: `refund:${deducted.ref}`,
      provider: options?.provider,
      reason: err instanceof Error ? err.message : "Unhandled exception in withCredits",
    });
    throw err;
  }
}