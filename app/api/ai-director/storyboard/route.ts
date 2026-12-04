import { safeFetch, getAllowedMediaHosts } from "@/lib/security/safeFetch";
// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type, Schema, Part } from "@google/genai";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import {
  checkAndDeductCredits,
  CREDIT_COSTS,
  estimateGeminiTextCostUsd,
  logApiCost,
  refundCredits,
} from "@/lib/billing/credits";
import type { WorkflowDirectorSettings } from "@/app/types/ai-director";

export interface MicroBeatDetail {
  timeWindowMs: string;
  actionAndMovement: string;
  cameraAngleAndMotion: string;
  expressionAndBodyLanguage: string;
  dialogueAndBackgroundVoice: string;
  backgroundToneAndSfx: string;
}

export interface StoryboardScene {
  sceneNumber: number;
  startSec: number;
  endSec: number;
  voiceAndDialogueStatus: "ON" | "OFF";
  characterAndProductSpec: string;
  environmentAndPropLayout: string;
  continuationFromPreviousScene: string;
  microBeats: MicroBeatDetail[];
  visualPrompt: string;
  motionOrCameraNote: string;
  narrationOrOverlayText: string;
  usesProductOrCharacterRef: boolean;
}

export interface StoryboardPlan {
  angleSummary: string;
  hook: string;
  characterAndVisualAnchor: string;
  environmentAndPropsMaster: string;
  voiceAndDialogueToggleState: "ENABLED" | "DISABLED";
  voiceoverScript: string;
  caption: string;
  hashtags: string[];
  scenes: StoryboardScene[];
}

const referenceAssetSchema = z
  .object({
    url: z.string().trim().max(4_000_000).optional(),
    kind: z.string().trim().max(100).optional(),
    label: z.string().trim().max(200).optional(),
    lockAcrossRuns: z.boolean().optional(),
  })
  .passthrough();

const recentAngleSchema = z
  .object({
    date: z.string().trim().max(40).optional(),
    hook: z.string().trim().max(500).optional(),
    angleSummary: z.string().trim().max(1000).optional(),
  })
  .passthrough();

const directorSettingsSchema = z
  .object({
    content_format: z.string().trim().min(1).max(100),
    visual_style: z.string().trim().min(1).max(200),
    audio_mode: z.string().trim().max(100).optional().default("voice_and_music"),
    aspect_ratio: z.string().trim().max(40).optional().default("9:16"),
    duration_seconds: z.union([z.number(), z.string()]).optional().default(30),
    voice_config: z
      .object({
        language: z.string().trim().max(32).optional(),
        preset: z.string().trim().max(100).optional(),
      })
      .passthrough()
      .optional(),
    detailed_brief: z
      .object({
        goal: z.string().trim().max(1500).optional(),
        coreIdea: z.string().trim().max(2000).optional(),
        charactersAndTone: z.string().trim().max(2000).optional(),
        pacingAndCta: z.string().trim().max(1500).optional(),
        storyArcNotes: z.string().trim().max(2000).optional(),
        avoidRules: z.string().trim().max(1500).optional(),
      })
      .passthrough()
      .optional(),
    style_blueprint: z.unknown().optional(),
    reference_assets: z.array(referenceAssetSchema).max(12).optional(),
    recent_angles: z.array(recentAngleSchema).max(40).optional(),
  })
  .passthrough();

const storyboardBodySchema = z
  .object({
    settings: directorSettingsSchema,
  })
  .strict();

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

function resolveVoiceToggle(settings: WorkflowDirectorSettings): boolean {
  const raw = settings as unknown as Record<string, unknown>;
  if (typeof raw.voice_and_dialogue_enabled === "boolean") {
    return raw.voice_and_dialogue_enabled;
  }
  if (typeof raw.dialogue_enabled === "boolean") {
    return raw.dialogue_enabled;
  }
  if (
    settings.audio_mode === "none" ||
    settings.audio_mode === "music_only" ||
    String(settings.audio_mode) === "silent"
  ) {
    if (raw.user_disabled_voice === true) return false;
  }
  return settings.audio_mode !== "none";
}

async function loadReferenceImageParts(
  refs: Array<{ url?: string; kind?: string; label?: string }>
): Promise<Part[]> {
  const parts: Part[] = [];
  for (const ref of refs.slice(0, 4)) {
    if (!ref?.url || typeof ref.url !== "string") continue;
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
      if (!ref.url.startsWith("https://")) continue;
      const res = await safeFetch(ref.url, { allowedHosts: getAllowedMediaHosts(), maxBytes: 15 * 1024 * 1024, timeoutMs: 12_000 });
      if (!res.response.ok) continue;
      const mimeType = res.response.headers.get("content-type") || "image/jpeg";
      if (!mimeType.startsWith("image/")) continue;
      const buf = res.buffer;
      parts.push({
        inlineData: {
          mimeType,
          data: buf.toString("base64"),
        },
      });
    } catch {
      // Skip unreachable reference image cleanly
    }
  }
  return parts;
}

function buildStoryboardPrompt(
  settings: WorkflowDirectorSettings,
  voiceEnabled: boolean
): string {
  const lockedRefs = (settings.reference_assets || []).filter(
    (a) => a.lockAcrossRuns && a.kind !== "style_example"
  );
  const recentHooks = (settings.recent_angles || [])
    .slice(-20)
    .map((entry, idx) => `${idx + 1}. [${entry.date}] ${entry.hook} - ${entry.angleSummary}`)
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
    "",
    "USER DETAILED BRIEF & IDEA (MUST MATCH FAITHFULLY):",
    `- Goal: ${brief.goal || "Engage audience and drive meaningful action"}`,
    `- Core Idea / Niche: ${brief.coreIdea || "General daily content"}`,
    `- Characters, Product & Tone: ${brief.charactersAndTone || "Consistent, natural, relatable"}`,
    `- Pacing & Call to Action: ${brief.pacingAndCta || "Strong opening hook, clear payoff, natural CTA"}`,
    `- Story Arc Notes: ${brief.storyArcNotes || "Continuous multi-scene story matching user idea"}`,
    `- Rules to Avoid: ${brief.avoidRules || "No studio brand names, no subject drift, no abrupt topic jumps"}`,
    "",
    "LOCKED CHARACTER / PRODUCT / REFERENCE ASSETS:",
    lockedRefs.length > 0
      ? lockedRefs
          .map((r) => `- (${r.kind}) ${r.label || "Reference"}: ${r.url}`)
          .join("\n")
      : "- None uploaded; define exact subject specs in characterAndVisualAnchor.",
    "",
    "STYLE & PACING BLUEPRINT:",
    styleBlueprintText,
    "",
    "RECENT ANGLES TO AVOID REPEATING:",
    recentHooks || "- None yet (first run).",
    "",
    "MANDATORY GLOBAL RULES:",
    "1. FAITHFUL SUBJECT & PRODUCT LOCK: If reference images are attached or described, inspect them carefully and lock the EXACT species/type (e.g., dog vs cat, exact product shape/colors) in characterAndVisualAnchor and every scene's characterAndProductSpec. Never swap a dog for a cat or alter product identity.",
    "2. EXHAUSTIVE SCENE DETAIL: For EVERY scene, write rich, thorough descriptions covering:",
    "   - characterAndProductSpec: exact species/type, size/scale, body proportions, color patterns, markings, fur/skin/material/fabric texture, facial features, body parts, outfits/accessories, and exact alignment with user's idea/reference.",
    "   - environmentAndPropLayout: setting, background, lighting, and EVERY prop/object with its exact color pattern and exact spatial position (left/right/center/foreground/background/surface).",
    "   - microBeats: break the 8-second scene into 4-5 granular millisecond-annotated beats (e.g. '0ms-1500ms', '1500ms-3500ms', '3500ms-6000ms', '6000ms-8000ms') detailing exact action/movement, camera angle & camera movement, facial expression & body pose, dialogue/background voice, and background tone/SFX.",
    "3. FULL CONTINUATION FOR SCENE 2+: For sceneNumber > 1, continuationFromPreviousScene MUST explicitly restate every carried-over character detail, prop position, color pattern, environment detail, and voice/audio continuity from the end of the previous scene so the next 8-second generation connects seamlessly without repeating already-finished actions.",
    `4. BACKGROUND VOICE & DIALOGUES TOGGLE (${voiceEnabled ? "ON" : "OFF"}):`,
    voiceEnabled
      ? "   - Toggle is ON: Explicitly state that background voice & dialogues are ENABLED in voiceAndDialogueToggleState ('ENABLED'), every scene's voiceAndDialogueStatus ('ON'), each microBeat's dialogueAndBackgroundVoice, and write a complete voiceoverScript aligned with the target duration."
      : "   - Toggle is OFF: Explicitly state that background voice & dialogues are DISABLED by toggle in voiceAndDialogueToggleState ('DISABLED') and every scene's voiceAndDialogueStatus ('OFF'). In every microBeat's dialogueAndBackgroundVoice and in voiceoverScript, explicitly note 'Voice & dialogue OFF per toggle - no spoken lines or voiceover; rely on visual action, ambient/SFX cues, and background music tone'.",
    `5. Generate ${clipCount} sequential scenes covering 0 to ${targetSec}s in ~8s units, and return 4 to 8 clean hashtags.`,
  ].join("\n");
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUser(req, {
    routeName: "ai-director-storyboard",
    maxRequests: 20,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const creditCost = CREDIT_COSTS.storyboard;
  const deducted = await checkAndDeductCredits({
    userId: auth.user.id,
    cost: creditCost,
    endpoint: "/api/ai-director/storyboard",
    provider: "gemini",
    estimatedCostUsd: 0.005,
  });
  if (!deducted.ok) return deducted.response;

  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/ai-director/storyboard",
        provider: "gemini",
        reason: "GEMINI_API_KEY not configured",
      });
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured on the server." },
        { status: 500 }
      );
    }

    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = storyboardBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/ai-director/storyboard",
        provider: "gemini",
        reason: "Invalid storyboard request payload",
      });
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const settings = parsed.data.settings as unknown as WorkflowDirectorSettings;
    const voiceEnabled = resolveVoiceToggle(settings);
    const lockedRefs = (settings.reference_assets || []).filter(
      (a) => a.lockAcrossRuns && a.kind !== "style_example"
    );

    const model = "gemini-2.5-flash";
    const ai = new GoogleGenAI({ apiKey });
    const promptText = buildStoryboardPrompt(settings, voiceEnabled);
    const imageParts = await loadReferenceImageParts(lockedRefs);

    const contents =
      imageParts.length > 0 ? [...imageParts, promptText] : promptText;

    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        responseMimeType: "application/json",
        responseSchema: storyboardResponseSchema,
        temperature: 0.65,
      },
    });

    const rawText = response.text;
    if (!rawText) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/ai-director/storyboard",
        provider: "gemini",
        reason: "Empty storyboard response",
      });
      return NextResponse.json(
        { error: "Gemini returned an empty storyboard response." },
        { status: 502 }
      );
    }

    const usage = (response as unknown as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }).usageMetadata;
    const estCost = estimateGeminiTextCostUsd({
      model,
      inputTokens: usage?.promptTokenCount,
      outputTokens: usage?.candidatesTokenCount,
    });

    await logApiCost({
      userId: auth.user.id,
      provider: `google:${model}`,
      endpoint: "/api/ai-director/storyboard",
      estimatedCostUsd: estCost || 0.005,
      creditsCharged: 0,
      metadata: {
        refImages: imageParts.length,
        durationSeconds: Number(settings.duration_seconds) === 30 ? 30 : 15,
      },
    });

    const storyboard: StoryboardPlan = JSON.parse(rawText);
    storyboard.voiceAndDialogueToggleState = voiceEnabled ? "ENABLED" : "DISABLED";
    storyboard.scenes = (storyboard.scenes || []).map((scene) => ({
      ...scene,
      voiceAndDialogueStatus: voiceEnabled ? "ON" : "OFF",
    }));

    return NextResponse.json({
      ok: true,
      storyboard,
    });
  } catch (err: unknown) {
    await refundCredits({
      userId: auth.user.id,
      amount: creditCost,
      endpoint: "/api/ai-director/storyboard",
      provider: "gemini",
      reason: err instanceof Error ? err.message : "Failed to generate storyboard",
    });
    const message = err instanceof Error ? err.message : "Failed to generate storyboard.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
