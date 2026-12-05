// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { checkRateLimit, getClientIp } from "@/lib/security";
import {
  assertGeminiResponseSafe,
  STRICT_GEMINI_SAFETY_SETTINGS,
  validateSafetyText,
} from "@/lib/safety-guardrail";

const regenerateClipSchema = z
  .object({
    jobId: z.string().trim().min(1).max(128),
    sceneIndex: z.number().int().min(0).max(50),
    visualPrompt: z.string().trim().min(1).max(2000),
    narration: z.string().trim().max(2000).optional().default(""),
    durationSeconds: z.number().int().min(1).max(60).optional().default(10),
  })
  .strict();

/** Credit functions are locked to the service role, so they must run via the server's own client. */
function getCreditAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server is missing Supabase service configuration.");
  return createSupabaseJsClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function POST(req: NextRequest) {
  let supabase: Awaited<ReturnType<typeof createClient>> | null = null;
  let jobId: string | null = null;
  let chargedClip = false;

  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-director-regen-clip:${ip}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json().catch(() => null);
    const parsedInput = regenerateClipSchema.safeParse(rawBody);
    if (!parsedInput.success) {
      return NextResponse.json(
        { error: "Invalid clip regeneration parameters." },
        { status: 400 }
      );
    }

    jobId = parsedInput.data.jobId;
    const { sceneIndex, visualPrompt, narration, durationSeconds } = parsedInput.data;

    const safetyCheck = validateSafetyText(`${visualPrompt}\n${narration}`);
    if (!safetyCheck.allowed) {
      return NextResponse.json({ error: safetyCheck.reason }, { status: 400 });
    }

    const { data: job, error: jobErr } = await supabase
      .from("generation_jobs")
      .select("id, user_id, storyboard_json, clips_json")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .single();

    if (jobErr || !job) {
      return NextResponse.json({ error: "Generation job not found" }, { status: 404 });
    }

    const { data: deductRows, error: deductErr } = await getCreditAdminClient().rpc("deduct_credits", {
      p_user_id: user.id,
      p_amount: 1,
      p_reason: "clip_regeneration",
      p_job_id: jobId,
      p_note: `Regenerate clip ${sceneIndex + 1}`,
    });

    const deductResult = Array.isArray(deductRows) ? deductRows[0] : deductRows;
    if (deductErr || !deductResult?.ok) {
      return NextResponse.json(
        { error: deductResult?.message || "Insufficient credits for clip regeneration." },
        { status: 402 }
      );
    }
    chargedClip = true;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not configured.");
    }

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Refine a single short-form video clip (Scene ${sceneIndex + 1}, ${durationSeconds}s).
Visual Prompt: ${visualPrompt}
Narration: ${narration}
Return JSON with { "visualPrompt": string, "narration": string, "clipNotes": string }.`,
      config: {
        responseMimeType: "application/json",
        safetySettings: STRICT_GEMINI_SAFETY_SETTINGS,
      },
    });

    assertGeminiResponseSafe(response);
    const parsed = JSON.parse(response.text || "{}");

    const storyboard =
      job.storyboard_json && typeof job.storyboard_json === "object" && !Array.isArray(job.storyboard_json)
        ? { ...(job.storyboard_json as Record<string, unknown>) }
        : {};
    const scenes = Array.isArray(storyboard.scenes) ? [...storyboard.scenes] : [];
    const existingScene =
      scenes[sceneIndex] && typeof scenes[sceneIndex] === "object"
        ? (scenes[sceneIndex] as Record<string, unknown>)
        : {};
    scenes[sceneIndex] = {
      ...existingScene,
      sceneNumber: sceneIndex + 1,
      visualPrompt: parsed.visualPrompt || visualPrompt,
      narration: parsed.narration || narration,
      durationSeconds,
      regeneratedAt: new Date().toISOString(),
    };
    storyboard.scenes = scenes;

    const clips = Array.isArray(job.clips_json) ? [...job.clips_json] : [];
    clips[sceneIndex] = {
      clipIndex: sceneIndex,
      sceneNumber: sceneIndex + 1,
      durationSeconds,
      visualPrompt: parsed.visualPrompt || visualPrompt,
      narration: parsed.narration || narration,
      status: "ready",
      updatedAt: new Date().toISOString(),
    };

    const { data: updatedJob, error: updateErr } = await supabase
      .from("generation_jobs")
      .update({
        storyboard_json: storyboard,
        clips_json: clips,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (updateErr) {
      throw new Error(updateErr.message);
    }

    return NextResponse.json({
      ok: true,
      job: updatedJob,
      remainingCredits: deductResult.remaining_credits,
    });
  } catch (err) {
    console.error("regenerate-clip error:", err);
    if (supabase && jobId && chargedClip) {
      await getCreditAdminClient().rpc("refund_job_credits", {
        p_job_id: jobId,
        p_note: "Refund after clip regeneration error",
      });
    }
    return NextResponse.json(
      { error: "Clip regeneration failed." },
      { status: 500 }
    );
  }
}