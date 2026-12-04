// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

const directorSettingsSchema = z
  .object({
    content_format: z.unknown().optional(),
    visual_style: z.unknown().optional(),
    audio_mode: z.unknown().optional(),
    aspect_ratio: z.unknown().optional(),
    duration_seconds: z.number().int().min(1).max(300).optional(),
    detailed_brief: z.unknown().optional(),
    reference_assets: z.unknown().optional(),
    style_blueprint: z.unknown().optional(),
    voice_config: z.unknown().optional(),
    auto_publish: z.boolean().optional(),
    recent_angles: z.unknown().optional(),
  })
  .strict();

const workflowPatchSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(128),
    settings: directorSettingsSchema,
    applyFromNextDay: z.boolean().optional(),
  })
  .strict();

const angleEntrySchema = z
  .object({
    date: z.string().trim().max(32).optional(),
    hook: z.string().trim().min(1).max(500),
    angleSummary: z.string().trim().min(1).max(1000),
  })
  .strict();

const workflowAnglePostSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(128),
    angleEntry: angleEntrySchema,
  })
  .strict();

export async function PATCH(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-director-wf-patch:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = workflowPatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Both 'workflowId' and valid 'settings' are required." },
        { status: 400 }
      );
    }

    const { workflowId, settings, applyFromNextDay = false } = parsed.data;

    const updatePayload: Record<string, unknown> = {};
    if (settings.content_format !== undefined) updatePayload.content_format = settings.content_format;
    if (settings.visual_style !== undefined) updatePayload.visual_style = settings.visual_style;
    if (settings.audio_mode !== undefined) updatePayload.audio_mode = settings.audio_mode;
    if (settings.aspect_ratio !== undefined) updatePayload.aspect_ratio = settings.aspect_ratio;
    if (settings.duration_seconds !== undefined) updatePayload.duration_seconds = settings.duration_seconds;
    if (settings.detailed_brief !== undefined) updatePayload.detailed_brief = settings.detailed_brief;
    if (settings.reference_assets !== undefined) updatePayload.reference_assets = settings.reference_assets;
    if (settings.style_blueprint !== undefined) updatePayload.style_blueprint = settings.style_blueprint;
    if (settings.voice_config !== undefined) updatePayload.voice_config = settings.voice_config;
    if (settings.auto_publish !== undefined) updatePayload.auto_publish = settings.auto_publish;
    if (settings.recent_angles !== undefined) updatePayload.recent_angles = settings.recent_angles;

    if (applyFromNextDay) {
      const { data: currentWf, error: fetchWfErr } = await supabase
        .from("workflows")
        .select("*")
        .eq("id", workflowId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (fetchWfErr) {
        console.error("ai-director/workflow fetch error:", fetchWfErr);
        return NextResponse.json({ error: "Failed to load workflow." }, { status: 500 });
      }
      if (!currentWf) {
        return NextResponse.json({ error: "Workflow not found." }, { status: 404 });
      }

      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);

      const currentBrief =
        currentWf.detailed_brief && typeof currentWf.detailed_brief === "object"
          ? (currentWf.detailed_brief as Record<string, unknown>)
          : {};

      const nextBrief = {
        ...currentBrief,
        _pending_next_day: {
          effectiveDate: tomorrow,
          updatedAt: new Date().toISOString(),
          settings: updatePayload,
        },
      };

      const { data: queuedWf, error: queueErr } = await supabase
        .from("workflows")
        .update({ detailed_brief: nextBrief })
        .eq("id", workflowId)
        .eq("user_id", user.id)
        .select("*")
        .single();

      if (queueErr) {
        console.error("ai-director/workflow queue error:", queueErr);
        return NextResponse.json({ error: "Failed to queue workflow settings." }, { status: 400 });
      }

      return NextResponse.json({
        ok: true,
        effectiveFromNextDay: true,
        effectiveDate: tomorrow,
        workflow: queuedWf,
      });
    }

    const { data, error } = await supabase
      .from("workflows")
      .update(updatePayload)
      .eq("id", workflowId)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) {
      console.error("ai-director/workflow update error:", error);
      return NextResponse.json({ error: "Failed to update workflow settings." }, { status: 400 });
    }
    if (!data) {
      return NextResponse.json({ error: "Workflow not found." }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      workflow: data,
    });
  } catch (err: unknown) {
    console.error("[PATCH /api/ai-director/workflow] error:", err);
    return NextResponse.json(
      { error: "Failed to update workflow settings." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-director-wf-post:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = workflowAnglePostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "'workflowId' and 'angleEntry' (with hook and angleSummary) are required." },
        { status: 400 }
      );
    }

    const { workflowId, angleEntry } = parsed.data;

    const { data: existing, error: fetchError } = await supabase
      .from("workflows")
      .select("id, recent_angles")
      .eq("id", workflowId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchError) {
      console.error("ai-director/workflow angle fetch error:", fetchError);
      return NextResponse.json({ error: "Failed to load workflow." }, { status: 400 });
    }
    if (!existing) {
      return NextResponse.json({ error: "Workflow not found." }, { status: 404 });
    }

    const currentAngles = Array.isArray(existing.recent_angles)
      ? existing.recent_angles
      : [];

    const normalizedEntry = {
      date: angleEntry.date || new Date().toISOString().slice(0, 10),
      hook: angleEntry.hook,
      angleSummary: angleEntry.angleSummary,
    };

    const nextAngles = [...currentAngles, normalizedEntry].slice(-30);

    const { data: updated, error: updateError } = await supabase
      .from("workflows")
      .update({ recent_angles: nextAngles })
      .eq("id", workflowId)
      .eq("user_id", user.id)
      .select("id, recent_angles")
      .single();

    if (updateError) {
      console.error("ai-director/workflow angle update error:", updateError);
      return NextResponse.json({ error: "Failed to append recent angle." }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      recent_angles: updated.recent_angles,
    });
  } catch (err: unknown) {
    console.error("[POST /api/ai-director/workflow] error:", err);
    return NextResponse.json(
      { error: "Failed to append recent angle." },
      { status: 500 }
    );
  }
}