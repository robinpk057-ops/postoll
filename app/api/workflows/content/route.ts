// Auth type: (a) user session via supabase.auth.getUser
import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

const registerContentSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(128),
    filePath: z.string().trim().min(1).max(512),
    fileType: z.enum(["post", "reel"]),
    uploadDescription: z.string().max(4000).nullable().optional(),
  })
  .strict();

const rollbackContentSchema = z
  .object({
    contentIds: z.array(z.string().trim().min(1).max(128)).max(100).optional().default([]),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit(`workflows-content-post:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "Please log in to Postoll first." },
        { status: 401 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Server is missing required Supabase configuration." },
        { status: 500 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = registerContentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "workflowId, filePath, and valid fileType ('post' or 'reel') are required." },
        { status: 400 }
      );
    }

    const { workflowId, filePath, fileType, uploadDescription } = parsed.data;

    if (filePath.includes("..") || !filePath.startsWith(`${user.id}/`)) {
      return NextResponse.json(
        { error: "That file path does not belong to this account." },
        { status: 403 }
      );
    }

    const supabaseAdmin = createSupabaseClient(
      supabaseUrl,
      serviceRoleKey,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    const {
      data: workflowRow,
      error: workflowLookupError,
    } = await supabaseAdmin
      .from("workflows")
      .select("id, user_id")
      .eq("id", workflowId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (workflowLookupError) {
      console.error("Register content workflow lookup error:", workflowLookupError);
      return NextResponse.json(
        { error: "Unable to verify workflow." },
        { status: 500 }
      );
    }

    if (!workflowRow) {
      return NextResponse.json(
        { error: "Workflow was not found or does not belong to this account." },
        { status: 404 }
      );
    }

    const lastSlash = filePath.lastIndexOf("/");
    const folder = filePath.slice(0, lastSlash);
    const fileName = filePath.slice(lastSlash + 1);

    const { data: listData, error: listError } =
      await supabaseAdmin.storage
        .from("postoll-media")
        .list(folder, { search: fileName });

    if (listError) {
      console.error("Register content storage list error:", listError);
      return NextResponse.json(
        { error: "Unable to verify the uploaded file." },
        { status: 500 }
      );
    }

    const fileExists = (listData ?? []).some(
      (item) => item.name === fileName
    );

    if (!fileExists) {
      return NextResponse.json(
        { error: "The uploaded file could not be found in storage." },
        { status: 400 }
      );
    }

    const { data: publicUrlData } = supabaseAdmin.storage
      .from("postoll-media")
      .getPublicUrl(filePath);

    const publicUrl = publicUrlData.publicUrl;

    const { data: contentRow, error: contentError } =
      await supabaseAdmin
        .from("content")
        .insert({
          user_id: user.id,
          workflow_id: workflowId,
          type: fileType,
          platform: null,
          title: null,
          idea: null,
          concept: null,
          creative_intent: null,
          image_direction: null,
          plan: null,
          image_url: publicUrl,
          caption: uploadDescription || null,
          hashtags: [],
          status: "queued",
          published_at: null,
        })
        .select()
        .single();

    if (contentError) {
      console.error("Register content insert error:", contentError);
      return NextResponse.json(
        { error: "Failed to save content record." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      contentId: contentRow.id,
    });
  } catch (error) {
    console.error("Register content API error:", error);
    return NextResponse.json(
      { error: "Unable to register uploaded content." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit(`workflows-content-delete:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "Please log in to Postoll first." },
        { status: 401 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Server is missing required Supabase configuration." },
        { status: 500 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = rollbackContentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid rollback payload." },
        { status: 400 }
      );
    }

    const contentIds = parsed.data.contentIds;
    if (contentIds.length === 0) {
      return NextResponse.json({ success: true });
    }

    const supabaseAdmin = createSupabaseClient(
      supabaseUrl,
      serviceRoleKey,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    const { error } = await supabaseAdmin
      .from("content")
      .delete()
      .in("id", contentIds)
      .eq("user_id", user.id);

    if (error) {
      console.error("Rollback content delete error:", error);
      return NextResponse.json(
        { error: "Unable to roll back content." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Rollback content API error:", error);
    return NextResponse.json(
      { error: "Unable to roll back content." },
      { status: 500 }
    );
  }
}