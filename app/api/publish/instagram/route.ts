// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import { checkAndDeductCredits, refundCredits } from "@/lib/billing/credits";
import {
  publishInstagramPost,
  PublishPostError,
} from "@/lib/instagram/publishPost";

export const maxDuration = 30;

const publishInstagramSchema = z
  .object({
    contentId: z.string().trim().min(1),
    accountId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

const PUBLISH_CREDITS_COST = 1;

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedUser(request, {
    routeName: "publish-instagram",
    maxRequests: 30,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;
  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = publishInstagramSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "contentId is required." },
      { status: 400 }
    );
  }

  const { contentId, accountId } = parsed.data;
  if (!accountId) {
    return NextResponse.json({ error: "accountId is required." }, { status: 400 });
  }

  const { data: ownedContent, error: contentErr } = await supabase
    .from("content")
    .select("id, user_id")
    .eq("id", contentId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (contentErr) {
    console.error("Instagram publish ownership lookup error:", contentErr);
    return NextResponse.json({ error: "Failed to verify content." }, { status: 500 });
  }

  if (!ownedContent) {
    return NextResponse.json({ error: "Content not found." }, { status: 404 });
  }

  const creditRes = await checkAndDeductCredits({
    userId: user.id,
    cost: PUBLISH_CREDITS_COST,
    endpoint: "/api/publish/instagram",
    provider: "instagram_graph",
  });
  if (!creditRes.ok) return creditRes.response;

  try {
    const result = await publishInstagramPost(user.id, contentId, accountId);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Instagram publish API error:", error);
    try {
      await refundCredits({
        userId: user.id,
        amount: PUBLISH_CREDITS_COST,
        endpoint: "/api/publish/instagram",
        provider: "instagram_graph",
        reason: "Instagram publish failed",
      });
    } catch (refundErr) {
      console.error("Instagram publish refund error:", refundErr);
    }

    if (error instanceof PublishPostError) {
      return NextResponse.json(
        { error: error.message, details: error.details },
        { status: error.status }
      );
    }

    return NextResponse.json(
      { error: "Unable to publish to Instagram." },
      { status: 500 }
    );
  }
}

