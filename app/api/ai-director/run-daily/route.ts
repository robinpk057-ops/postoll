import {
  assertGeminiResponseSafe,
  STRICT_GEMINI_SAFETY_SETTINGS,
} from "@/lib/safety-guardrail";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { GoogleGenAI, Type, Schema } from "@google/genai";
import sharp from "sharp";
import type {
  RecentAngleEntry,
  WorkflowDirectorSettings,
} from "@/app/types/ai-director";
import type { StoryboardPlan } from "@/app/api/ai-director/storyboard/route";
import {
  CREDIT_COSTS,
  checkAndDeductCredits,
  estimateGeminiTextCostUsd,
  logApiCost,
  refundCredits,
} from "@/lib/billing/credits";

export const maxDuration = 120;

function getSupabaseServerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }

  return createClient(url, key, {
    auth: { persistSession: false },
  });
}

const storyboardResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    angleSummary: { type: Type.STRING },
    hook: { type: Type.STRING },
    characterAndVisualAnchor: { type: Type.STRING },
    voiceoverScript: { type: Type.STRING },
    caption: { type: Type.STRING },
    hashtags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sceneNumber: { type: Type.INTEGER },
          startSec: { type: Type.INTEGER },
          endSec: { type: Type.INTEGER },
          visualPrompt: { type: Type.STRING },
          motionOrCameraNote: { type: Type.STRING },
          narrationOrOverlayText: { type: Type.STRING },
          usesProductOrCharacterRef: { type: Type.BOOLEAN },
        },
        required: [
          "sceneNumber",
          "startSec",
          "endSec",
          "visualPrompt",
          "motionOrCameraNote",
          "narrationOrOverlayText",
          "usesProductOrCharacterRef",
        ],
      },
    },
  },
  required: [
    "angleSummary",
    "hook",
    "characterAndVisualAnchor",
    "voiceoverScript",
    "caption",
    "hashtags",
    "scenes",
  ],
};

function buildDailyPrompt(settings: WorkflowDirectorSettings): string {
  const lockedRefs = (settings.reference_assets || []).filter(
    (a) => a.lockAcrossRuns && a.kind !== "style_example"
  );
  const recentHooks = (settings.recent_angles || [])
    .slice(-20)
    .map(
      (entry, idx) =>
        `${idx + 1}. [${entry.date}] ${entry.hook} — ${entry.angleSummary}`
    )
    .join("\n");

  const styleBlueprintText = settings.style_blueprint
    ? JSON.stringify(settings.style_blueprint)
    : "None provided; infer pacing and framing best suited to the platform and visual style.";

  const brief = settings.detailed_brief || {
    goal: "",
    coreIdea: "",
    charactersAndTone: "",
    pacingAndCta: "",
  };

  return [
    "You are an expert social media creative director and scriptwriter.",
    "Generate a fresh, high-retention daily content storyboard in JSON matching the response schema.",
    "",
    "WORKFLOW CONFIGURATION:",
    `- Content Format: ${settings.content_format}`,
    `- Visual Style: ${settings.visual_style}`,
    `- Audio Mode: ${settings.audio_mode}`,
    `- Aspect Ratio: ${settings.aspect_ratio}`,
    `- Target Duration (seconds, if video): ${settings.duration_seconds}`,
    `- Language: ${settings.voice_config?.language || "en"}`,
    `- Voice Preset: ${settings.voice_config?.preset || "warm_clear"}`,
    "",
    "USER DETAILED BRIEF:",
    `- Goal: ${brief.goal || "Engage audience and drive meaningful action"}`,
    `- Core Idea / Niche: ${brief.coreIdea || "General daily content"}`,
    `- Characters, Brand & Tone: ${brief.charactersAndTone || "Consistent, natural, relatable"}`,
    `- Pacing & Call to Action: ${brief.pacingAndCta || "Strong opening hook, clear payoff, natural CTA"}`,
    `- Story Arc Notes (for multi-part/serialized stories): ${brief.storyArcNotes || "Standalone daily episode unless specified"}`,
    `- Rules to Avoid: ${brief.avoidRules || "No cliches, no robotic filler, no repetitive phrasing"}`,
    "",
    "LOCKED PRODUCT / CHARACTER REFERENCE ASSETS:",
    lockedRefs.length > 0
      ? lockedRefs
          .map((r) => `- (${r.kind}) ${r.label || "Reference"}: ${r.url}`)
          .join("\n")
      : "- None uploaded; define a clear, consistent character/product description in characterAndVisualAnchor.",
    "",
    "STYLE & PACING BLUEPRINT (from user inspiration examples):",
    styleBlueprintText,
    "",
    "RECENT ANGLES TO AVOID REPEATING:",
    recentHooks || "- None yet (first run).",
    "",
    "GENERATION RULES:",
    "1. Produce a brand-new hook and angle distinct from RECENT ANGLES.",
    "2. Keep character appearance, product traits, and visual style consistent across every scene.",
    "3. If content_format is 'video', cover 0 to duration_seconds in logical sequential scenes and match voiceoverScript length naturally to duration_seconds.",
    "4. If audio_mode is 'music_only' or 'none', keep voiceoverScript empty or concise overlay/caption guidance only.",
    "5. If content_format is 'image' or 'carousel', represent each slide/frame as a numbered scene entry and write clean caption + hashtags.",
    "6. Return 4 to 8 relevant hashtags without leading # duplicates or empty strings.",
  ].join("\n");
}

function getDimensionsForAspect(aspectRatio: string): { width: number; height: number } {
  switch (aspectRatio) {
    case "9:16":
      return { width: 896, height: 1592 };
    case "16:9":
      return { width: 1408, height: 792 };
    case "4:5":
      return { width: 1024, height: 1280 };
    case "1:1":
    default:
      return { width: 1024, height: 1024 };
  }
}

async function generateLowBudgetCoverImage(params: {
  prompt: string;
  aspectRatio: string;
  referenceImageUrl?: string | null;
  userId: string;
  supabase: ReturnType<typeof getSupabaseServerClient>;
  jobId: string;
}): Promise<{ imageUrl: string | null; costUsd: number }> {
  const { width, height } = getDimensionsForAspect(params.aspectRatio);
  let rawBuffer: Buffer | null = null;
  let providerUsed = "none";
  let costUsd = 0;

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();

  // Use Cloudflare FLUX Schnell (6 steps) when no reference image is locked; use Gemini Image when reference consistency is needed
  if (accountId && apiToken && !params.referenceImageUrl) {
    try {
      const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      const cfRes = await fetch(cfUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt: `${params.prompt.slice(0, 1800)}. Clean studio visual, no text, no watermark.`, steps: 6,
        }),
      });
      if (cfRes.ok) {
        const ct = cfRes.headers.get("content-type") || "";
        if (ct.includes("image/")) {
          rawBuffer = Buffer.from(await cfRes.arrayBuffer());
          providerUsed = "cloudflare_flux";
          costUsd = 0.003;
        } else {
          const json = await cfRes.json().catch(() => ({}));
          const b64 =
            json?.result?.image ||
            (Array.isArray(json?.result?.images) ? json.result.images[0] : null) ||
            json?.image;
          if (typeof b64 === "string" && b64.length > 0) {
            rawBuffer = Buffer.from(
              b64.startsWith("data:") ? b64.split(",")[1] || "" : b64,
              "base64"
            );
            providerUsed = "cloudflare_flux";
            costUsd = 0.003;
          }
        }
      }
    } catch {
      // Fall through to Gemini image if available
    }
  }

  if (!rawBuffer && process.env.GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const gemImgModel = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
      let refPart: { inlineData: { mimeType: string; data: string } } | null = null;
      if (params.referenceImageUrl && /^https?:\/\//i.test(params.referenceImageUrl)) {
        try {
          const r = await fetch(params.referenceImageUrl);
          if (r.ok) {
            const mimeType = (r.headers.get("content-type") || "image/jpeg").split(";")[0];
            const data = Buffer.from(await r.arrayBuffer()).toString("base64");
            refPart = { inlineData: { mimeType, data } };
          }
        } catch {}
      }
      const imgPrompt = `Create a clean ${params.aspectRatio} social media visual with no text or watermarks${refPart ? ", preserving the exact product/character from the attached reference image" : ""}: ${params.prompt.slice(0, 1500)}`;
      const resp = await ai.models.generateContent({
        model: gemImgModel,
        contents: refPart ? [refPart, imgPrompt] : imgPrompt,
        config: { responseModalities: ["TEXT", "IMAGE"] },
      });
      const parts = resp.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.inlineData?.data) {
          rawBuffer = Buffer.from(p.inlineData.data, "base64");
          providerUsed = "gemini_image";
          costUsd = 0.039;
          break;
        }
      }
    } catch {
      // Non-blocking image fallback
    }
  }

  if (!rawBuffer || rawBuffer.length === 0) {
    return { imageUrl: null, costUsd: 0 };
  }

  const normalized = await sharp(rawBuffer)
    .resize(width, height, { fit: "cover", position: "centre" })
    .jpeg({ quality: 85 })
    .toBuffer();

  // Upload to Supabase Storage ('content-media' or 'media') if bucket exists
  const bucketsToTry = ["workflow-media", "content-media", "media", "public"];
  for (const bucket of bucketsToTry) {
    const filePath = `auto/${params.userId}/${params.jobId}.jpg`;
    const { error: upErr } = await params.supabase.storage
      .from(bucket)
      .upload(filePath, normalized, {
        contentType: "image/jpeg",
        upsert: true,
      });
    if (!upErr) {
      const { data: pub } = params.supabase.storage
        .from(bucket)
        .getPublicUrl(filePath);
      if (pub?.publicUrl) {
        await logApiCost({
          userId: params.userId,
          provider: providerUsed,
          endpoint: "/api/ai-director/run-daily:image",
          estimatedCostUsd: costUsd,
          creditsCharged: 0,
        });
        return { imageUrl: pub.publicUrl, costUsd };
      }
    }
  }

  await logApiCost({
    userId: params.userId,
    provider: providerUsed,
    endpoint: "/api/ai-director/run-daily:image",
    estimatedCostUsd: costUsd,
    creditsCharged: 0,
  });

  return {
    imageUrl: `data:image/jpeg;base64,${normalized.toString("base64")}`,
    costUsd,
  };
}

export async function POST(req: NextRequest) {
  let jobId: string | null = null;
  let supabase: ReturnType<typeof getSupabaseServerClient> | null = null;
  let deductedUserId: string | null = null;
  let deductedCredits = 0;

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured on the server." },
        { status: 500 }
      );
    }

    const cronSecret = process.env.CRON_SECRET;
    const authHeader = req.headers.get("authorization");
    const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
    let sessionUserId: string | null = null;

    if (!isCronAuthorized) {
      const sessionSupabase = await createSessionClient();
      const {
        data: { user },
      } = await sessionSupabase.auth.getUser();
      if (!user) {
        return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
      }
      sessionUserId = user.id;
    }

    const body = await req.json().catch(() => ({}));
    const workflowId: string | undefined = body?.workflowId;
    const runDate: string =
      body?.runDate || new Date().toISOString().slice(0, 10);

    if (!workflowId) {
      return NextResponse.json(
        { error: "'workflowId' is required." },
        { status: 400 }
      );
    }

    supabase = getSupabaseServerClient();

    const { data: workflow, error: wfError } = await supabase
      .from("workflows")
      .select("*")
      .eq("id", workflowId)
      .single();

    if (wfError || !workflow) {
      return NextResponse.json(
        { error: wfError?.message || "Workflow not found." },
        { status: 404 }
      );
    }

    if (sessionUserId && workflow.user_id !== sessionUserId) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const userId: string | undefined = workflow.user_id;
    if (!userId) {
      return NextResponse.json(
        { error: "Workflow is missing 'user_id'." },
        { status: 400 }
      );
    }

    const { data: existingJob } = await supabase
      .from("generation_jobs")
      .select("*")
      .eq("workflow_id", workflowId)
      .eq("run_date", runDate)
      .maybeSingle();

    if (existingJob && existingJob.status !== "failed") {
      return NextResponse.json({
        ok: true,
        deduplicated: true,
        job: existingJob,
      });
    }

    const creditCost = CREDIT_COSTS.storyboard;
    const creditDeducted = await checkAndDeductCredits({
      userId,
      cost: creditCost,
      endpoint: "/api/ai-director/run-daily",
      provider: "gemini_storyboard",
      estimatedCostUsd: 0.002,
    });

    if (!creditDeducted.ok) {
      return creditDeducted.response;
    }

    deductedUserId = userId;
    deductedCredits = creditCost;

    if (existingJob && existingJob.status === "failed") {
      jobId = existingJob.id;
      await supabase
        .from("generation_jobs")
        .update({
          status: "scripting",
          error_message: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", jobId);
    } else {
      const { data: insertedJob, error: jobInsertError } = await supabase
        .from("generation_jobs")
        .insert({
          workflow_id: workflowId,
          user_id: userId,
          run_date: runDate,
          status: "scripting",
          credits_charged: creditCost,
        })
        .select("*")
        .single();

      if (jobInsertError || !insertedJob) {
        throw new Error(jobInsertError?.message || "Failed to create generation job.");
      }
      jobId = insertedJob.id;
    }

    const settings: WorkflowDirectorSettings = {
      id: workflow.id,
      content_format: workflow.content_format || "image",
      visual_style: workflow.visual_style || "brand",
      audio_mode: workflow.audio_mode || "voiceover_music",
      aspect_ratio: workflow.aspect_ratio || "4:5",
      duration_seconds: workflow.duration_seconds || 30,
      detailed_brief: workflow.detailed_brief || {
        goal: "",
        coreIdea: "",
        charactersAndTone: "",
        pacingAndCta: "",
      },
      reference_assets: Array.isArray(workflow.reference_assets)
        ? workflow.reference_assets
        : [],
      style_blueprint: workflow.style_blueprint || null,
      voice_config: workflow.voice_config || {
        language: "en",
        preset: "warm_clear",
      },
      auto_publish:
        typeof workflow.auto_publish === "boolean" ? workflow.auto_publish : true,
      recent_angles: Array.isArray(workflow.recent_angles)
        ? workflow.recent_angles
        : [],
    };

    const ai = new GoogleGenAI({ apiKey });
    const prompt = buildDailyPrompt(settings);

    // Budget-first model order: fast/cheap models first, Pro only as fallback
    const modelsToTry = [
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
    ];
    let response;
    let modelUsed = modelsToTry[0];
    let lastGenError: unknown;

    for (const modelName of modelsToTry) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          response = await ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: storyboardResponseSchema,
              safetySettings: STRICT_GEMINI_SAFETY_SETTINGS,
            },
          });
          modelUsed = modelName;
          break;
        } catch (genErr: unknown) {
          lastGenError = genErr;
          const msg = (
            genErr instanceof Error ? genErr.message : String(genErr)
          ).toLowerCase();
          const isTransient =
            msg.includes("503") ||
            msg.includes("unavailable") ||
            msg.includes("429") ||
            msg.includes("resource_exhausted") ||
            msg.includes("high demand") ||
            msg.includes("overloaded") ||
            msg.includes("fetch failed");
          if (!isTransient || attempt === 2) {
            break;
          }
          await new Promise((r) => setTimeout(r, 1200 * attempt));
        }
      }
      if (response) break;
    }

    if (!response) {
      throw lastGenError || new Error("All Gemini models returned high demand / unavailable.");
    }

    assertGeminiResponseSafe(response);
    const rawText = response.text;
    if (!rawText) {
      throw new Error("Gemini returned an empty storyboard response.");
    }

    const usage = response.usageMetadata;
    const textCostUsd = estimateGeminiTextCostUsd({
      model: modelUsed,
      inputTokens: usage?.promptTokenCount,
      outputTokens: usage?.candidatesTokenCount,
    });
    if (textCostUsd > 0) {
      await logApiCost({
        userId,
        provider: `gemini:${modelUsed}`,
        endpoint: "/api/ai-director/run-daily:storyboard",
        estimatedCostUsd: textCostUsd,
        creditsCharged: 0,
      });
    }

    const storyboard: StoryboardPlan = JSON.parse(rawText);

    const newAngle: RecentAngleEntry = {
      date: runDate,
      hook: storyboard.hook,
      angleSummary: storyboard.angleSummary,
    };
    const nextRecentAngles = [...settings.recent_angles, newAngle].slice(-30);

    const { error: angleUpdateError } = await supabase
      .from("workflows")
      .update({ recent_angles: nextRecentAngles })
      .eq("id", workflowId);

    if (angleUpdateError) {
      throw new Error(`Failed to update recent_angles: ${angleUpdateError.message}`);
    }

    // Generate a low-budget visual cover/asset so scheduled posts have media ready
    const firstSceneVisual =
      Array.isArray(storyboard.scenes) && storyboard.scenes[0]?.visualPrompt
        ? storyboard.scenes[0].visualPrompt
        : storyboard.characterAndVisualAnchor || storyboard.hook;

    const lockedRefUrl = (settings.reference_assets || []).find((a) => a.lockAcrossRuns && a.url)?.url || null;
    const { imageUrl } = await generateLowBudgetCoverImage({
      prompt: `${storyboard.hook}. ${firstSceneVisual}. Style: ${settings.visual_style}.`,
      aspectRatio: settings.aspect_ratio || "4:5",
      referenceImageUrl: lockedRefUrl,
      userId,
      supabase,
      jobId: jobId || crypto.randomUUID(),
    });

    const hashtagLine = storyboard.hashtags
      .map((t) => (t.startsWith("#") ? t : `#${t}`))
      .join(" ");
    const fullCaption = hashtagLine
      ? `${storyboard.caption}\n\n${hashtagLine}`
      : storyboard.caption;

    const contentType =
      settings.content_format === "video"
        ? "reel"
        : settings.content_format === "carousel"
          ? "carousel"
          : "post";

    const { data: createdContent, error: contentError } = await supabase
      .from("content")
      .insert({
        user_id: userId,
        workflow_id: workflow.id,
        type: contentType,
        title: storyboard.hook.slice(0, 120),
        caption: fullCaption,
        hashtags: Array.isArray(storyboard.hashtags) ? storyboard.hashtags : [],
        image_url: imageUrl,
        status: settings.auto_publish ? "queued" : "draft",
      })
      .select("id")
      .single();

    if (contentError) {
      console.error("[POST /api/ai-director/run-daily] content insert warning:", contentError.message);
    }

    const outputPostId: string | null = !contentError && createdContent?.id ? createdContent.id : null;

    const { data: completedJob, error: completeError } = await supabase
      .from("generation_jobs")
      .update({
        status: "completed",
        storyboard_json: storyboard,
        output_post_id: outputPostId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .select("*")
      .single();

    if (completeError) {
      throw new Error(`Failed to finalize generation job: ${completeError.message}`);
    }

    return NextResponse.json({
      ok: true,
      deduplicated: false,
      job: completedJob,
      storyboard,
      imageUrl,
      modelUsed,
      estimatedTextCostUsd: textCostUsd,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Daily generation job failed.";
    console.error("[POST /api/ai-director/run-daily] error:", message);

    if (deductedUserId && deductedCredits > 0) {
      await refundCredits({
        userId: deductedUserId,
        amount: deductedCredits,
        endpoint: "/api/ai-director/run-daily",
        provider: "gemini_storyboard",
        reason: message,
      });
    }

    if (supabase && jobId) {
      await supabase
        .from("generation_jobs")
        .update({
          status: "failed",
          error_message: message,
          updated_at: new Date().toISOString(),
        })
        .eq("id", jobId);
    }

    return NextResponse.json({ error: message }, { status: 500 });
  }
}




