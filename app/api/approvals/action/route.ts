// Auth type: (a) user session via supabase.auth.getUser + signed approval token
import { NextRequest, NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";
import { DEFAULT_TIKTOK_SETTINGS, dispatchApprovalEmail } from "@/lib/approval";

const approvalActionSchema = z
  .object({
    token: z.string().trim().min(1).max(512),
    contentId: z.string().trim().min(1).max(128).optional(),
    action: z.enum(["approve", "regenerate"]),
    tiktokSettings: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const ALREADY_FINALIZED_STATUSES = new Set([
  "approved",
  "posted",
  "published",
  "queued",
]);

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing Supabase service role configuration.");
  }
  return createServiceClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`approvals-action-get:${ip}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const token = req.nextUrl.searchParams.get("token")?.trim();
    const contentIdParam = req.nextUrl.searchParams.get("contentId")?.trim();
    if (!token) {
      return NextResponse.json({ error: "Token is required." }, { status: 400 });
    }

    const sessionSupabase = await createSessionClient();
    const {
      data: { user },
      error: authErr,
    } = await sessionSupabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseAdmin = getAdminClient();
    let query = supabaseAdmin
      .from("content")
      .select(
        "id, user_id, workflow_id, title, caption, hashtags, image_url, platform, type, status, approval_expires_at, tiktok_settings"
      )
      .eq("approval_token", token)
      .eq("user_id", user.id);

    if (contentIdParam) {
      query = query.eq("id", contentIdParam);
    }

    const { data: item, error } = await query.maybeSingle();

    if (error || !item) {
      return NextResponse.json(
        { error: "Invalid or already-used approval token." },
        { status: 404 }
      );
    }

    const isExpired =
      item.approval_expires_at &&
      new Date(item.approval_expires_at).getTime() <= Date.now();

    if (isExpired) {
      return NextResponse.json(
        { error: "This approval link has expired." },
        { status: 410 }
      );
    }

    if (ALREADY_FINALIZED_STATUSES.has(String(item.status || "").toLowerCase())) {
      return NextResponse.json(
        { error: "This content item has already been approved or posted." },
        { status: 409 }
      );
    }

    let workflowName: string | null = null;
    if (item.workflow_id) {
      const { data: wf } = await supabaseAdmin
        .from("workflows")
        .select("name")
        .eq("id", item.workflow_id)
        .eq("user_id", user.id)
        .maybeSingle();
      workflowName = wf?.name ?? null;
    }

    return NextResponse.json({
      ok: true,
      item: {
        ...item,
        workflow_name: workflowName,
        tiktok_settings: {
          ...DEFAULT_TIKTOK_SETTINGS,
          ...(item.tiktok_settings || {}),
        },
      },
    });
  } catch (err) {
    console.error("[GET /api/approvals/action] error:", err);
    return NextResponse.json(
      { error: "Failed to load approval." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`approvals-action-post:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const sessionSupabase = await createSessionClient();
    const {
      data: { user },
      error: authErr,
    } = await sessionSupabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = approvalActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "'token' and 'action' ('approve' | 'regenerate') are required." },
        { status: 400 }
      );
    }

    const { token, contentId, action, tiktokSettings } = parsed.data;
    const supabaseAdmin = getAdminClient();

    let lookupQuery = supabaseAdmin
      .from("content")
      .select(
        "id, user_id, workflow_id, title, caption, image_url, status, approval_expires_at"
      )
      .eq("approval_token", token)
      .eq("user_id", user.id);

    if (contentId) {
      lookupQuery = lookupQuery.eq("id", contentId);
    }

    const { data: item, error } = await lookupQuery.maybeSingle();

    if (error || !item) {
      return NextResponse.json(
        { error: "Invalid or already-used approval token." },
        { status: 404 }
      );
    }

    const isExpired =
      item.approval_expires_at &&
      new Date(item.approval_expires_at).getTime() <= Date.now();

    if (isExpired) {
      return NextResponse.json(
        { error: "This approval link has expired." },
        { status: 410 }
      );
    }

    if (ALREADY_FINALIZED_STATUSES.has(String(item.status || "").toLowerCase())) {
      return NextResponse.json(
        { error: "This content item has already been approved or posted." },
        { status: 409 }
      );
    }

    if (action === "approve") {
      const mergedTikTok = {
        ...DEFAULT_TIKTOK_SETTINGS,
        ...(tiktokSettings || {}),
      };

      // Single-use atomic transition: clear approval_token and verify token + user ownership + status.
      const { data: consumed, error: updErr } = await supabaseAdmin
        .from("content")
        .update({
          status: "queued",
          approval_token: null,
          approval_expires_at: null,
          tiktok_settings: mergedTikTok,
        })
        .eq("id", item.id)
        .eq("user_id", user.id)
        .eq("approval_token", token)
        .not("status", "in", '("approved","posted","published","queued")')
        .select("id")
        .maybeSingle();

      if (updErr) {
        throw new Error(updErr.message);
      }
      if (!consumed) {
        return NextResponse.json(
          { error: "Approval token already used or content already finalized." },
          { status: 409 }
        );
      }

      return NextResponse.json({
        ok: true,
        action: "approve",
        contentId: item.id,
        status: "queued",
      });
    }

    if (action === "regenerate") {
      const { data: rotated, error: rotErr } = await supabaseAdmin
        .from("content")
        .update({
          approval_token: null,
          approval_expires_at: null,
        })
        .eq("id", item.id)
        .eq("user_id", user.id)
        .eq("approval_token", token)
        .select("id")
        .maybeSingle();

      if (rotErr || !rotated) {
        return NextResponse.json(
          { error: "Approval token already used." },
          { status: 409 }
        );
      }

      let workflowName: string | null = null;
      if (item.workflow_id) {
        const { data: wf } = await supabaseAdmin
          .from("workflows")
          .select("name")
          .eq("id", item.workflow_id)
          .eq("user_id", user.id)
          .maybeSingle();
        workflowName = wf?.name ?? null;
      }

      const dispatched = await dispatchApprovalEmail({
        supabaseAdmin,
        contentId: item.id,
        userId: user.id,
        workflowName,
        title: item.title,
        caption: item.caption,
        previewUrl: item.image_url,
        siteUrl: req.nextUrl.origin,
      });

      return NextResponse.json({
        ok: true,
        action: "regenerate",
        contentId: item.id,
        status: "awaiting_approval",
        emailSent: dispatched.sent,
      });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (err) {
    console.error("[POST /api/approvals/action] error:", err);
    return NextResponse.json(
      { error: "Approval action failed." },
      { status: 500 }
    );
  }
}