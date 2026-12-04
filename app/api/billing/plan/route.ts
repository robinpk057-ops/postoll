// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import { PLAN_CONFIGS } from "@/lib/plans";

const validPlanKeys = Object.keys(PLAN_CONFIGS) as [string, ...string[]];

const planRequestSchema = z
  .object({
    planTier: z.string().trim().min(1).max(64),
  })
  .strict();

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUser(req, {
    routeName: "billing-plan-post",
    maxRequests: 20,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const rawBody: unknown = await req.json().catch(() => null);
  const parsed = planRequestSchema.safeParse(rawBody);
  if (!parsed.success || !validPlanKeys.includes(parsed.data.planTier)) {
    return NextResponse.json(
      { error: "Invalid plan tier selected." },
      { status: 400 }
    );
  }

  return NextResponse.json(
    {
      error:
        "Direct plan activation requires verified checkout payment. Use /api/billing/checkout to subscribe or /api/billing/portal to manage your existing plan.",
    },
    { status: 403 }
  );
}