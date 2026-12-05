// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import { checkAndDeductCredits, refundCredits } from "@/lib/billing/credits";
import {
  publishFacebookPost,
  PublishFacebookError,
} from "@/lib/facebook/publishPost";

const publishFacebookSchema = z
  .object({
    contentId: z.string().trim().min(1),
    accountId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

const PUBLISH_CREDITS_COST = 1;

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUser(req, {
    routeName: "publish-facebook",
    maxRequests: 30,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;
  const rawBody: unknown = await req.json().catch(() => null);
  const parsed = publishFacebookSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "contentId is required" },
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
    console.error("Facebook publish ownership lookup error:", contentErr);
    return NextResponse.json({ error: "Failed to verify content." }, { status: 500 });
  }

  if (!ownedContent) {
    return NextResponse.json({ error: "Content not found." }, { status: 404 });
  }

  const creditRes = await checkAndDeductCredits({
    userId: user.id,
    cost: PUBLISH_CREDITS_COST,
    endpoint: "/api/publish/facebook",
    provider: "facebook_graph",
  });
  if (!creditRes.ok) return creditRes.response;

  try {
    const result = await publishFacebookPost(user.id, contentId, accountId);

    const { error: updateErr } = await supabase
      .from("content")
      .update({
        status: "published",
        published_at: new Date().toISOString(),
        platform: "facebook",
      })
      .eq("id", contentId)
      .eq("user_id", user.id);

    if (updateErr) {
      throw new Error(updateErr.message);
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error("Facebook publish route error:", err);
    try {
      await refundCredits({
        userId: user.id,
        amount: PUBLISH_CREDITS_COST,
        endpoint: "/api/publish/facebook",
        provider: "facebook_graph",
        reason: "Facebook publish failed",
      });
    } catch (refundErr) {
      console.error("Facebook publish refund error:", refundErr);
    }

    if (err instanceof PublishFacebookError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Publish failed." }, { status: 500 });
  }
}

