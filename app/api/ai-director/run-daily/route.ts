import { isNonBase64MediaUrl, verifyStoredObjectExists } from "@/lib/scheduler/reliability";
// Auth type: (a) user session via supabase.auth.getUser
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";
import { safeFetch, getAllowedMediaHosts } from "@/lib/security/safeFetch";
import { jsonErrorResponse } from "@/lib/security/errorResponse";
import {
  assertGeminiResponseSafe,
  STRICT_GEMINI_SAFETY_SETTINGS,
} from "@/lib/safety-guardrail";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { GoogleGenAI, Type, Schema, Part } from "@google/genai";
import sharp from "sharp";
import type {
  RecentAngleEntry,
  WorkflowDirectorSettings,
} from "@/app/types/ai-director";
import type { StoryboardPlan } from "@/app/api/ai-director/storyboard/route";
import { buildManagerDirectorGuidance, superviseAndRepairStoryboard } from "@/lib/ai-director/production-manager";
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
    environmentAndPropsMaster: { type: Type.STRING },
    voiceAndDialogueToggleState: {
      type: Type.STRING,
      enum: ["ENABLED", "DISABLED"],
    },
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
          voiceAndDialogueStatus: {
            type: Type.STRING,
            enum: ["ON", "OFF"],
          },
          characterAndProductSpec: { type: Type.STRING },
          environmentAndPropLayout: { type: Type.STRING },
          continuationFromPreviousScene: { type: Type.STRING },
          microBeats: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                timeWindowMs: { type: Type.STRING },
                actionAndMovement: { type: Type.STRING },
                cameraAngleAndMotion: { type: Type.STRING },
                expressionAndBodyLanguage: { type: Type.STRING },
                dialogueAndBackgroundVoice: { type: Type.STRING },
                backgroundToneAndSfx: { type: Type.STRING },
              },
              required: [
                "timeWindowMs",
                "actionAndMovement",
                "cameraAngleAndMotion",
                "expressionAndBodyLanguage",
                "dialogueAndBackgroundVoice",
                "backgroundToneAndSfx",
              ],
            },
          },
          visualPrompt: { type: Type.STRING },
          motionOrCameraNote: { type: Type.STRING },
          narrationOrOverlayText: { type: Type.STRING },
          usesProductOrCharacterRef: { type: Type.BOOLEAN },
        },
        required: [
          "sceneNumber",
          "startSec",
          "endSec",
          "voiceAndDialogueStatus",
          "characterAndProductSpec",
          "environmentAndPropLayout",
          "continuationFromPreviousScene",
          "microBeats",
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
    "environmentAndPropsMaster",
    "voiceAndDialogueToggleState",
    "voiceoverScript",
    "caption",
    "hashtags",
    "scenes",
  ],
};

function collectReferenceAssets(
  workflow: Record<string, unknown>,
  settings: WorkflowDirectorSettings
): Array<{ url: string; kind: string; label: string }> {
  const results: Array<{ url: string; kind: string; label: string }> = [];
  const seen = new Set<string>();

  const pushUrl = (u: unknown, kind: string, label: string) => {
    if (typeof u === "string" && u.trim().length > 0) {
      const trimmed = u.trim();
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        results.push({ url: trimmed, kind, label });
      }
    }
  };

  for (const a of settings.reference_assets || []) {
    if (a?.kind !== "style_example") {
      pushUrl(a?.url, a?.kind || "reference", a?.label || "Reference Asset");
    }
  }

  for (const key of [
    "reference_image_url",
    "character_image_url",
    "product_image_url",
    "image_url",
  ]) {
    pushUrl(workflow[key], key, key);
  }

  const briefObj = (workflow.detailed_brief || {}) as Record<string, unknown>;
  for (const key of [
    "referenceImageUrl",
    "characterImageUrl",
    "productImageUrl",
    "imageUrl",
  ]) {
    pushUrl(briefObj[key], key, key);
  }

  return results;
}

function resolveVoiceToggle(
  workflow: Record<string, unknown>,
  settings: WorkflowDirectorSettings
): boolean {
  if (typeof workflow.voice_and_dialogue_enabled === "boolean") {
    return workflow.voice_and_dialogue_enabled;
  }
  if (typeof workflow.dialogue_enabled === "boolean") {
    return workflow.dialogue_enabled;
  }
  const raw = settings as unknown as Record<string, unknown>;
  if (typeof raw.voice_and_dialogue_enabled === "boolean") {
    return raw.voice_and_dialogue_enabled;
  }
  if (workflow.user_disabled_voice === true || raw.user_disabled_voice === true) {
    return false;
  }
  return String(settings.audio_mode) !== "none";
}

async function loadReferenceImageParts(
  refs: Array<{ url: string; kind: string; label: string }>
): Promise<Part[]> {
  const parts: Part[] = [];
  for (const ref of refs.slice(0, 4)) {
    try {
      if (ref.url.startsWith("data:")) {
        const match = ref.url.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) {
          parts.push({
            inlineData: { mimeType: match[1], data: match[2] },
          });
        }
        continue;
      }
      const res = await safeFetch(ref.url, {
        allowedHosts: getAllowedMediaHosts(),
        maxBytes: 15 * 1024 * 1024,
        timeoutMs: 12_000,
      });
      if (!res.response.ok) continue;
      const mimeType = (res.response.headers.get("content-type") || "image/jpeg").split(";")[0];
      if (!mimeType.startsWith("image/")) continue;
      parts.push({
        inlineData: {
          mimeType,
          data: res.buffer.toString("base64"),
        },
      });
    } catch {
      // Skip unreachable or disallowed image cleanly
    }
  }
  return parts;
}

function buildDailyPrompt(
  settings: WorkflowDirectorSettings,
  refs: Array<{ url: string; kind: string; label: string }>,
  voiceEnabled: boolean
): string {
  const recentHooks = (settings.recent_angles || [])
    .slice(-20)
    .map(
      (entry, idx) =>
        `${idx + 1}. [${entry.date}] ${entry.hook} - ${entry.angleSummary}`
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

  const targetSec = Number(settings.duration_seconds) === 30 ? 30 : 15;
  const clipCount = targetSec === 30 ? 4 : 2;

  return [
    "You are an expert film director, continuity supervisor, and scriptwriter for Postoll.",
    "Generate a maximally detailed, continuity-locked daily content storyboard in JSON matching the response schema.",
    "",
    "WORKFLOW CONFIGURATION:",
    `- Content Format: ${settings.content_format}`,
    `- Visual Style: ${settings.visual_style}`,
    `- Audio Mode: ${settings.audio_mode}`,
    `- Background Voice & Dialogues Toggle: ${voiceEnabled ? "ON (ENABLED)" : "OFF (DISABLED)"}`,
    `- Aspect Ratio: ${settings.aspect_ratio}`,
    `- Target Duration: ${targetSec} seconds (${clipCount} sequential ~8-second generation units)`,
    `- Language: ${settings.voice_config?.language || "en"}`,
    `- Voice Preset: ${settings.voice_config?.preset || "warm_clear"}`,
    `- Target Market / Timezone: ${brief.targetMarket || "Global"} / ${brief.timezone || "UTC"}`,
    "",
    "USER DETAILED BRIEF & IDEA (MUST MATCH FAITHFULLY):",
    `- Goal: ${brief.goal || "Engage audience and drive meaningful action"}`,
    `- Core Idea / Niche: ${brief.coreIdea || "General daily content"}`,
    `- Characters, Product & Tone: ${brief.charactersAndTone || "Consistent, natural, relatable"}`,
    `- Pacing & Call to Action: ${brief.pacingAndCta || "Strong opening hook, clear payoff, natural CTA"}`,
    `- Story Arc Notes: ${brief.storyArcNotes || "Continuous multi-scene story matching user idea"}`,
    `- Rules to Avoid: ${brief.avoidRules || "No cliches, no subject swap, no abrupt topic jumps"}`,
    "",
    "UPLOADED CHARACTER / PRODUCT / REFERENCE ASSETS:",
    refs.length > 0
      ? refs.map((r) => `- (${r.kind}) ${r.label}: ${r.url}`).join("\n")
      : "- None uploaded; define exact subject specs in characterAndVisualAnchor.",
    "",
    "STYLE & PACING BLUEPRINT:",
    styleBlueprintText,
    "",
    "RECENT ANGLES TO AVOID REPEATING:",
    recentHooks || "- None yet (first run).",
    "",
    "MANDATORY GLOBAL RULES:",
    "1. FAITHFUL SUBJECT & PRODUCT LOCK: Inspect any attached reference images carefully. Keep the EXACT species/type (e.g., dog vs cat vs fox, exact product shape, colors, markings) in characterAndVisualAnchor and every scene's characterAndProductSpec. Never swap a dog for a cat or fox.",
    "2. EXHAUSTIVE SCENE DETAIL: For EVERY scene, write rich, thorough descriptions covering:",
    "   - characterAndProductSpec: exact species/type, size/scale, body proportions, color patterns, markings, fur/skin/material/fabric texture, facial features, body parts, outfits/accessories, and exact alignment with user's idea/reference.",
    "   - environmentAndPropLayout: setting, background, lighting, and EVERY prop/object with its exact color pattern and exact spatial position (left/right/center/foreground/background/surface).",
    "   - microBeats: break the 8-second scene into 4-5 granular millisecond-annotated beats (e.g. '0ms-1500ms', '1500ms-3500ms', '3500ms-6000ms', '6000ms-8000ms') detailing exact action/movement, camera angle & camera movement, facial expression & body pose, dialogue/background voice, and background tone/SFX.",
    "3. FULL CONTINUATION FOR SCENE 2+: For sceneNumber > 1, continuationFromPreviousScene MUST explicitly restate every carried-over character detail, prop position, color pattern, environment detail, and voice/audio continuity from the end of the previous scene so the next 8-second generation connects seamlessly without repeating already-finished actions.",
    `4. BACKGROUND VOICE & DIALOGUES TOGGLE (${voiceEnabled ? "ON" : "OFF"}):`,
    voiceEnabled
      ? "   - Toggle is ON: Set voiceAndDialogueToggleState='ENABLED', each scene's voiceAndDialogueStatus='ON', populate dialogueAndBackgroundVoice in every microBeat and narrationOrOverlayText in every scene, and write a complete voiceoverScript."
      : "   - Toggle is OFF: Set voiceAndDialogueToggleState='DISABLED', each scene's voiceAndDialogueStatus='OFF', and note in dialogueAndBackgroundVoice / narrationOrOverlayText that spoken voice & dialogue are OFF per toggle while keeping visual action and background sound/music notes.",
    settings.content_format === "image"
      ? "5. Generate 1 single still-image scene (sceneNumber=1) with a rich, detailed visualPrompt for static image generation, plus an engaging caption and 4 to 8 clean hashtags."
      : `5. Generate ${clipCount} sequential scenes covering 0 to ${targetSec}s in ~8s units, and return 4 to 8 clean hashtags.`,
    "",
    buildManagerDirectorGuidance({
      userIdea: brief.coreIdea || brief.goal || "",
      charactersAndTone: brief.charactersAndTone || "",
      voiceEnabled,
      captionsRequested: /caption|subtitle/i.test(`${brief.pacingAndCta || ""} ${brief.storyArcNotes || ""}`),
      contentFormat: settings.content_format,
      hasReferenceAssets: refs.length > 0,
      pastLearnings: (settings.recent_angles || []).map((a) => `${a.hook}: ${a.angleSummary}`),
    }),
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
          prompt: `${params.prompt.slice(0, 1800)}. Clean studio visual, no text, no watermark.`,
          steps: 6,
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
          const r = await safeFetch(params.referenceImageUrl, {
            allowedHosts: getAllowedMediaHosts(),
            maxBytes: 15 * 1024 * 1024,
            timeoutMs: 12_000,
          });
          if (r.response.ok) {
            const mimeType = (r.response.headers.get("content-type") || "image/jpeg").split(";")[0];
            const data = r.buffer.toString("base64");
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

  const bucketsToTry = ["postoll-media", "reels", "workflow-media", "content-media", "media", "public"];
  for (const bucket of bucketsToTry) {
    const filePath = `auto/${params.userId}/${params.jobId}.jpg`;
    const { error: upErr } = await params.supabase.storage
      .from(bucket)
      .upload(filePath, normalized, {
        contentType: "image/jpeg",
        upsert: true,
      });
    if (!upErr) {
      const folderPrefix = `auto/${params.userId}`;
      const objectName = `${params.jobId}.jpg`;
      const verified = await verifyStoredObjectExists({
        folderPrefix,
        objectName,
        listObjects: async (prefix) => {
          const { data, error } = await params.supabase.storage
            .from(bucket)
            .list(prefix, { limit: 20, search: objectName });
          return { data, error };
        },
      });
      const { data: pub } = params.supabase.storage
        .from(bucket)
        .getPublicUrl(filePath);
      if (verified && isNonBase64MediaUrl(pub?.publicUrl)) {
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

  // Never store base64 data: URLs in DB or return them as persisted media URLs
  return { imageUrl: null, costUsd };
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

      if (jobInsertError?.code === "23505") {
        await refundCredits({
          userId,
          amount: creditCost,
          endpoint: "/api/ai-director/run-daily",
          provider: "gemini_storyboard",
          reason: "Duplicate generation job for workflow_id and run_date",
        });
        deductedUserId = null;
        deductedCredits = 0;

        const { data: conflictJob } = await supabase
          .from("generation_jobs")
          .select("*")
          .eq("workflow_id", workflowId)
          .eq("run_date", runDate)
          .maybeSingle();

        return NextResponse.json(
          { ok: true, deduplicated: true, job: conflictJob || null },
          { status: 200 }
        );
      }

      if (jobInsertError || !insertedJob) {
        throw new Error(jobInsertError?.message || "Failed to create generation job.");
      }
      jobId = insertedJob.id;
    }

    // Promote any queued "next day onwards" edits once runDate reaches effectiveDate
    const rawBrief =
      workflow.detailed_brief && typeof workflow.detailed_brief === "object"
        ? (workflow.detailed_brief as Record<string, unknown>)
        : null;
    const pendingNextDay =
      rawBrief?._pending_next_day && typeof rawBrief._pending_next_day === "object"
        ? (rawBrief._pending_next_day as {
            effectiveDate?: string;
            settings?: Record<string, unknown>;
          })
        : null;

    if (
      pendingNextDay?.effectiveDate &&
      pendingNextDay?.settings &&
      runDate >= pendingNextDay.effectiveDate
    ) {
      const promotedFields: Record<string, unknown> = {
        ...pendingNextDay.settings,
      };
      const cleanBrief: Record<string, unknown> = {
        ...(typeof promotedFields.detailed_brief === "object" && promotedFields.detailed_brief
          ? (promotedFields.detailed_brief as Record<string, unknown>)
          : rawBrief || {}),
      };
      delete cleanBrief._pending_next_day;
      promotedFields.detailed_brief = cleanBrief;

      const { data: promotedWf } = await supabase
        .from("workflows")
        .update(promotedFields)
        .eq("id", workflowId)
        .select("*")
        .single();

      if (promotedWf) {
        Object.assign(workflow, promotedWf);
      }
    }

    const settings: WorkflowDirectorSettings = {
      id: workflow.id,
      content_format: (() => {
        const wfFmt = String(workflow.content_format || "").toLowerCase();
        const reqFmt = String(
          (body as Record<string, unknown>)?.contentFormat ||
            (body as Record<string, unknown>)?.contentType ||
            ""
        ).toLowerCase();
        if (wfFmt === "video" || wfFmt === "reel") return "video";
        if (wfFmt === "image") return "image";
        if (wfFmt === "carousel") return "carousel";
        if (reqFmt === "image") return "image";
        return "video";
      })(),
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

    const refAssets = collectReferenceAssets(workflow as Record<string, unknown>, settings);
    const voiceEnabled = resolveVoiceToggle(workflow as Record<string, unknown>, settings);
    const promptText = buildDailyPrompt(settings, refAssets, voiceEnabled);
    const imageParts = await loadReferenceImageParts(refAssets);
    const contents = imageParts.length > 0 ? [...imageParts, promptText] : promptText;

    const ai = new GoogleGenAI({ apiKey });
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
            contents,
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
    storyboard.voiceAndDialogueToggleState = voiceEnabled ? "ENABLED" : "DISABLED";
    storyboard.scenes = (storyboard.scenes || []).map((scene) => ({
      ...scene,
      voiceAndDialogueStatus: voiceEnabled ? "ON" : "OFF",
    }));

    const firstSceneVisual =
      Array.isArray(storyboard.scenes) && storyboard.scenes[0]?.visualPrompt
        ? storyboard.scenes[0].visualPrompt
        : storyboard.characterAndVisualAnchor || storyboard.hook;

    const primaryRefUrl = refAssets[0]?.url || null;
    const { imageUrl } = await generateLowBudgetCoverImage({
      prompt: `${storyboard.hook}. ${firstSceneVisual}. Style: ${settings.visual_style}.`,
      aspectRatio: settings.aspect_ratio || "4:5",
      referenceImageUrl: primaryRefUrl,
      userId,
      supabase,
      jobId: jobId || crypto.randomUUID(),
    });

    if (!imageUrl || imageUrl.startsWith("data:")) {
      throw new Error(
        "Media asset was not persisted to storage; marking job failed and refunding credits."
      );
    }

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
        storyboard_json: {
          ...storyboard,
          content_format: settings.content_format,
        },
        output_post_id: outputPostId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .select("*")
      .single();

    if (completeError) {
      throw new Error(`Failed to finalize generation job: ${completeError.message}`);
    }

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
      console.error("[POST /api/ai-director/run-daily] recent_angles update warning:", angleUpdateError.message);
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

    await reportProjectIncident({
      fingerprint: `run-daily-error:${message.slice(0, 80)}`,
      source: "watchdog_probe",
      severity: "critical",
      category: "ai_generation",
      title: "AI Director Daily Generation Failed",
      summary: message,
      recommendedAction: "Inspect generation_jobs error_message and provider API status.",
      affectedRouteOrFeature: "/api/ai-director/run-daily",
      affectedUserId: deductedUserId ?? null,
    }).catch(() => {});

    return jsonErrorResponse("Daily generation job failed.", 500, err);
  }
}