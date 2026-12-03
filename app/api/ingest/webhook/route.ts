// Auth type: (c) API key via Authorization Bearer pk_live_... with per-key rate limit
import { NextResponse } from "next/server";
import { createClient as createAdmin } from "@supabase/supabase-js";
import { z } from "zod";
import { hashApiKey } from "@/lib/api-keys";

export const maxDuration = 60;

const ingestBodySchema = z
  .object({
    video_url: z.string().trim().max(2048).optional(),
    image_url: z.string().trim().max(2048).optional(),
    caption: z.string().trim().max(3000).nullable().optional(),
    scheduled_at: z.string().trim().max(100).nullable().optional(),
    workflow_id: z.string().trim().max(128).nullable().optional(),
    platform: z.string().trim().max(50).optional(),
  })
  .strict();

const KEY_RATE_WINDOW_MS = 60_000;
const KEY_RATE_MAX_REQUESTS = 30;
const keyRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkApiKeyRateLimit(keyId: string): boolean {
  const now = Date.now();
  const bucket = keyRateBuckets.get(keyId);
  if (!bucket || bucket.resetAt <= now) {
    keyRateBuckets.set(keyId, { count: 1, resetAt: now + KEY_RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= KEY_RATE_MAX_REQUESTS) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdmin(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function POST(req: Request) {
  try {
    const auth = req.headers.get("authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";

    if (!token || !token.startsWith("pk_live_")) {
      return NextResponse.json({ error: "Missing or invalid API key" }, { status: 401 });
    }

    const admin = getAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const keyHash = hashApiKey(token);
    const prefix = token.slice(0, 12);

    const { data: keyRow, error: keyError } = await admin
      .from("api_keys")
      .select("id, user_id, revoked_at")
      .eq("key_prefix", prefix)
      .eq("key_hash", keyHash)
      .maybeSingle();

    if (keyError || !keyRow || keyRow.revoked_at) {
      return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
    }

    const keyId = String(keyRow.id);
    if (!checkApiKeyRateLimit(keyId)) {
      return NextResponse.json({ error: "Rate limit exceeded for API key" }, { status: 429 });
    }

    const userId = String(keyRow.user_id);

    await admin
      .from("api_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", keyRow.id);

    const rawBody: unknown = await req.json().catch(() => null);
    const parsedBody = ingestBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: "Invalid ingest payload", details: parsedBody.error.flatten() },
        { status: 400 }
      );
    }

    const body = parsedBody.data;
    const mediaUrl = (body.video_url || body.image_url || "").trim();
    const caption = body.caption?.trim() || null;
    const scheduledAt = body.scheduled_at?.trim() || null;
    const workflowId = body.workflow_id?.trim() || null;
    const platform = (body.platform || "instagram").toLowerCase();

    if (!mediaUrl || !mediaUrl.startsWith("https://")) {
      return NextResponse.json(
        { error: "video_url or image_url (public https URL) is required" },
        { status: 400 }
      );
    }

    const isVideo =
      Boolean(body.video_url) || /\.(mp4|mov|webm)(\?|$)/i.test(mediaUrl);

    if (workflowId) {
      const { data: wf } = await admin
        .from("workflows")
        .select("id")
        .eq("id", workflowId)
        .eq("user_id", userId)
        .maybeSingle();

      if (!wf) {
        return NextResponse.json(
          { error: "workflow_id not found or does not belong to key owner" },
          { status: 400 }
        );
      }
    }

    const { data: content, error: contentError } = await admin
      .from("content")
      .insert({
        user_id: userId,
        workflow_id: workflowId,
        type: isVideo ? "reel" : "post",
        platform,
        image_url: mediaUrl,
        caption,
        hashtags: [],
        status: "queued",
      })
      .select("id, status, type, image_url")
      .single();

    if (contentError || !content) {
      return NextResponse.json(
        { error: contentError?.message || "Failed to create content" },
        { status: 500 }
      );
    }

    if (scheduledAt) {
      const when = new Date(scheduledAt);
      if (!Number.isNaN(when.getTime())) {
        const dateStr = when.toISOString().slice(0, 10);
        const timeStr = when.toISOString().slice(11, 19);

        try {
          await admin.from("calendar_posts").insert({
            user_id: userId,
            scheduled_date: dateStr,
            scheduled_time: timeStr,
            timezone: "UTC",
            media_url: mediaUrl,
            caption,
            status: "queued",
            account_id: null,
          });
        } catch {
          // calendar_posts optional
        }
      }
    }

    return NextResponse.json({
      success: true,
      contentId: content.id,
      status: content.status,
      type: content.type,
      scheduled_at: scheduledAt,
    });
  } catch (err) {
    console.error("ingest webhook error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Ingest failed" },
      { status: 500 }
    );
  }
}
