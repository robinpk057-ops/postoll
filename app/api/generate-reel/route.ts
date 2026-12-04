// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import { checkAndDeductCredits, refundCredits } from "@/lib/billing/credits";

type JsonObject = Record<string, unknown>;
type SupportedAspectRatio = "1:1" | "9:16" | "16:9" | "4:5";

type SimplifiedScene = {
  scene: number;
  description?: string;
  duration?: string;
};

type MicroBeat = {
  timeWindowMs?: string;
  actionAndMovement?: string;
  cameraAngleAndMotion?: string;
  expressionAndBodyLanguage?: string;
  dialogueAndBackgroundVoice?: string;
  backgroundToneAndSfx?: string;
};

type DetailedScene = {
  scene?: number;
  sceneNumber?: number;
  scenePurpose?: string;
  storyBeat?: string;
  description?: string;
  duration?: string;
  generationUnit?: number;
  shotType?: string;
  camera?: string;
  cameraMovement?: string;
  composition?: string;
  environment?: string;
  environmentAndPropLayout?: string;
  characters?: unknown;
  characterAndProductSpec?: string;
  continuationFromPreviousScene?: string;
  microBeats?: MicroBeat[];
  characterAction?: string;
  importantObjects?: unknown;
  lighting?: string;
  mood?: string;
  audio?: string;
  voiceAndDialogueStatus?: "ON" | "OFF" | string;
  musicMoment?: string;
  soundEffects?: unknown;
  dialogue?: string;
  narrationOrOverlayText?: string;
  motionOrCameraNote?: string;
  continuityFromPrevious?: string;
  continuityToNext?: string;
  startState?: string;
  endState?: string;
  transition?: string;
  visualPriority?: string;
  generationPrompt?: string;
  negativePrompt?: string;
  [key: string]: unknown;
};

type ReelProduction = {
  required?: boolean;
  duration?: string | null;
  targetGenerationResolution?: string;
  generationUnitDuration?: string;
  generationStrategy?: string;
  hook?: string;
  storyPremise?: string;
  emotionalProgression?: string;
  beginning?: string;
  middle?: string;
  ending?: string;
  finalPayoff?: string;
  characterAndVisualAnchor?: string;
  environmentAndPropsMaster?: string;
  voiceAndDialogueToggleState?: "ENABLED" | "DISABLED" | string;
  voiceoverScript?: string;
  characterBible?: unknown[];
  environmentBible?: Record<string, unknown>;
  objectBible?: unknown[];
  cinematographyBible?: Record<string, unknown>;
  audioBible?: Record<string, unknown>;
  continuityRules?: Record<string, unknown>;
  referenceAssets?: Array<{ url?: string; kind?: string; label?: string; lockAcrossRuns?: boolean }>;
  scenes?: DetailedScene[];
};

type VisualStrategy = {
  subjectType?: string;
  mainSubject?: string;
  secondarySubjects?: string[];
  environment?: string;
  action?: string;
  mood?: string;
  visualStyle?: string;
  lighting?: string;
  composition?: string;
  camera?: string;
  colorDirection?: string;
};

type GenerateReelRequest = {
  plan: {
    originalRequest?: string;
    title?: string;
    concept?: string;
    creativeIntent?: string;
    visualStrategy?: VisualStrategy;
    reelProduction?: ReelProduction;
    scenes?: SimplifiedScene[];
  };
  scene?: SimplifiedScene;
  reelDuration?: "15" | "30";
  aspectRatio?: SupportedAspectRatio;
  hasReferenceImage?: boolean;
  referenceImageUrl?: string | null;
  previousFrameUrl?: string | null;
  voiceAndDialogueEnabled?: boolean;
};

const generateReelSchema = z.object({
  plan: z.object({
    originalRequest: z.string().max(4000).optional(),
    title: z.string().max(500).optional(),
    concept: z.string().max(4000).optional(),
    creativeIntent: z.string().max(4000).optional(),
    visualStrategy: z.record(z.string(), z.unknown()).optional(),
    reelProduction: z.record(z.string(), z.unknown()).optional(),
    scenes: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
  scene: z.object({
    scene: z.number().int().min(1).max(100),
    description: z.string().max(4000).optional(),
    duration: z.string().max(64).optional(),
  }),
  reelDuration: z.enum(["15", "30"]).optional(),
  aspectRatio: z.enum(["1:1", "9:16", "16:9", "4:5"]).optional(),
  hasReferenceImage: z.boolean().optional(),
  referenceImageUrl: z.string().max(2048).nullable().optional(),
  previousFrameUrl: z.string().max(2048).nullable().optional(),
  voiceAndDialogueEnabled: z.boolean().optional(),
});

const DEFAULT_VIDEO_MODEL = "bytedance/seedance-2.0-mini";
const REEL_CREDITS_COST = 2;

function getOpenRouterApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("Video generation service is not configured.");
  }
  return apiKey;
}

function sanitizePromptText(input: string): string {
  return input
    .replace(/\b(pixar|disney|dreamworks|ghibli|illumination|nickelodeon|cartoon network|sora|marvel|dc comics)\b/gi, "stylized")
    .replace(/\b(teenage mutant ninja turtles?|ninja turtles?|tmnt|michelangelo|leonardo|donatello|raphael)\b/gi, "original stylized cartoon turtle")
    .replace(/\b(super mario|mario|luigi|sonic|pikachu|pokemon|pokÃƒÆ’Ã‚Â©mon|spider-?man|batman|superman|mickey mouse|spongebob|minion|minions)\b/gi, "original stylized cartoon character")
    .trim();
}

function prettyJson(value: unknown): string {
  if (value === undefined || value === null) return "";
  try {
    return sanitizePromptText(JSON.stringify(value, null, 2));
  } catch {
    return sanitizePromptText(String(value));
  }
}

function findDetailedScene(
  plan: GenerateReelRequest["plan"],
  requestedScene: SimplifiedScene
): DetailedScene {
  const detailedScenes = plan.reelProduction?.scenes ?? [];
  const targetNum = Number(requestedScene.scene);
  const match = detailedScenes.find(
    (scene) => Number(scene.scene ?? scene.sceneNumber) === targetNum
  );
  if (match) return match;

  return {
    scene: targetNum,
    description: requestedScene.description ?? "",
    duration: requestedScene.duration ?? "8 seconds",
    generationPrompt: requestedScene.description ?? "",
  };
}

function findPreviousScene(
  plan: GenerateReelRequest["plan"],
  sceneNumber: number
): DetailedScene | null {
  const scenes = plan.reelProduction?.scenes ?? [];
  return (
    scenes.find((scene) => Number(scene.scene ?? scene.sceneNumber) === sceneNumber - 1) ??
    null
  );
}

function formatMicroBeats(beats?: MicroBeat[]): string {
  if (!Array.isArray(beats) || beats.length === 0) {
    return "0ms-2000ms: Establish shot & initial motion; 2000ms-5000ms: Core subject/prop action; 5000ms-8000ms: Expressive beat & transition readiness.";
  }
  return beats
    .map((b, idx) =>
      [
        `Beat ${idx + 1} [${b.timeWindowMs || "0ms-8000ms"}]:`,
        `  - Action & Movement: ${b.actionAndMovement || ""}`,
        `  - Camera Angle & Motion: ${b.cameraAngleAndMotion || ""}`,
        `  - Expression & Pose: ${b.expressionAndBodyLanguage || ""}`,
        `  - Voice & Dialogue: ${b.dialogueAndBackgroundVoice || ""}`,
        `  - Background Tone & SFX: ${b.backgroundToneAndSfx || ""}`,
      ].join("\n")
    )
    .join("\n");
}

function buildScenePrompt(params: {
  plan: GenerateReelRequest["plan"];
  scene: DetailedScene;
  previousScene: DetailedScene | null;
  reelDuration: "15" | "30";
  aspectRatio: SupportedAspectRatio;
  hasReferenceImage: boolean;
  hasPreviousFrame: boolean;
  voiceEnabled: boolean;
}): string {
  const {
    plan,
    scene,
    previousScene,
    reelDuration,
    aspectRatio,
    hasReferenceImage,
    hasPreviousFrame,
    voiceEnabled,
  } = params;

  const production = plan.reelProduction;
  const visual = plan.visualStrategy;
  const sceneNumber = Number(scene.scene ?? scene.sceneNumber ?? 1);

  const rawPrompt = `
POSTOLL - DETAILED CONTINUITY-LOCKED VIDEO GENERATION PROMPT

Generate ONE ~8-second clip belonging to a ${reelDuration}-second film.
Aspect ratio: ${aspectRatio}.
Chained from previous clip last frame: ${hasPreviousFrame ? "YES - continue directly from the exact starting frame and spatial state" : "NO - opening scene"}.
User character/product reference image attached: ${hasReferenceImage ? "YES - match exact subject/product identity" : "NO"}.
Background voice & dialogues toggle: ${voiceEnabled ? "ON" : "OFF"}.

[USER IDEA & CREATIVE GOAL]
Original request: ${plan.originalRequest ?? ""}
Title: ${plan.title ?? ""}
Concept: ${plan.concept ?? ""}
Creative intent: ${plan.creativeIntent ?? ""}
Visual style: ${visual?.visualStyle ?? (production?.cinematographyBible ? prettyJson(production?.cinematographyBible) : "Rich detailed visual style")}

[MASTER CHARACTER & PRODUCT SPECIFICATION]
${scene.characterAndProductSpec || production?.characterAndVisualAnchor || prettyJson(production?.characterBible ?? [])}

[ENVIRONMENT, PROPS, COLORS & SPATIAL POSITIONS]
${scene.environmentAndPropLayout || production?.environmentAndPropsMaster || prettyJson(production?.environmentBible ?? {})}

[CONTINUATION FROM PREVIOUS SCENE]
${
  sceneNumber > 1
    ? scene.continuationFromPreviousScene ||
      scene.continuityFromPrevious ||
      scene.startState ||
      (previousScene ? `Continue seamlessly from Scene ${sceneNumber - 1}: ${prettyJson(previousScene)}` : "Continue directly from prior clip.")
    : "Scene 1 (Starting scene): Establish exact subject appearance, proportions, colors, environment, and prop positions cleanly."
}

[MILLISECOND / MICRO-BEAT TIMELINE (0ms -> 8000ms)]
${formatMicroBeats(scene.microBeats)}

[SCENE SUMMARY, CAMERA & AUDIO]
Scene ${sceneNumber} description: ${scene.description || scene.generationPrompt || ""}
Camera & movement: ${scene.camera || ""} | ${scene.cameraMovement || scene.motionOrCameraNote || ""}
Lighting & mood: ${scene.lighting || visual?.lighting || ""} | ${scene.mood || visual?.mood || ""}
Voice & dialogue instruction: ${
    voiceEnabled
      ? `ON - ${scene.dialogue || scene.narrationOrOverlayText || production?.voiceoverScript || "Natural spoken dialogue/voiceover matching beat timing."}`
      : "OFF - Toggle is OFF: do not invent spoken dialogue or voiceover; keep audio strictly aligned with visual action and ambient/music tone."
  }
Negative constraints: ${scene.negativePrompt || "No subject species swap, no sudden prop teleportation without camera cut, no jarring jumps."}
`.trim();

  return sanitizePromptText(rawPrompt);
}

async function createVideoJob(params: {
  apiKey: string;
  prompt: string;
  aspectRatio: SupportedAspectRatio;
  previousFrameUrl?: string | null;
  referenceImageUrl?: string | null;
  generateAudio: boolean;
}): Promise<string> {
  const {
    apiKey,
    prompt,
    aspectRatio,
    previousFrameUrl,
    referenceImageUrl,
    generateAudio,
  } = params;

  const model = process.env.OPENROUTER_VIDEO_MODEL || DEFAULT_VIDEO_MODEL;

  const payload: Record<string, unknown> = {
    model,
    prompt,
    duration: Number(process.env.OPENROUTER_VIDEO_DURATION) || 5,
    aspect_ratio: aspectRatio,
    generate_audio: generateAudio,
  };

  if (previousFrameUrl) {
    payload.frame_images = [
      {
        url: previousFrameUrl,
        frame_type: "first_frame",
      },
    ];
    if (referenceImageUrl) {
      payload.input_references = [
        {
          type: "image_url",
          image_url: { url: referenceImageUrl },
        },
      ];
    }
  } else if (referenceImageUrl) {
    payload.input_references = [
      {
        type: "image_url",
        image_url: { url: referenceImageUrl },
      },
    ];
  }

  const response = await fetch("https://openrouter.ai/api/v1/videos", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3001",
      "X-Title": "Postoll",
    },
    body: JSON.stringify(payload),
  });

  const rawText = await response.text();
  let data: JsonObject = {};
  try {
    data = JSON.parse(rawText) as JsonObject;
  } catch {
    throw new Error(`OpenRouter returned invalid JSON. HTTP ${response.status}`);
  }

  if (!response.ok) {
    throw new Error(`OpenRouter video request failed with HTTP ${response.status}.`);
  }

  const jobId =
    typeof data.id === "string"
      ? data.id
      : typeof data.job_id === "string"
      ? data.job_id
      : null;

  if (!jobId) {
    throw new Error(
      "Video provider accepted the request but did not return a video job ID."
    );
  }

  return jobId;
}

async function waitForVideoJob(
  apiKey: string,
  jobId: string
): Promise<JsonObject> {
  const maxAttempts = 90;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await fetch(
      `https://openrouter.ai/api/v1/videos/${encodeURIComponent(jobId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
      }
    );

    const rawText = await response.text();
    let data: JsonObject = {};
    try {
      data = JSON.parse(rawText) as JsonObject;
    } catch {
      throw new Error(
        `Video provider returned invalid JSON while checking job status. HTTP ${response.status}`
      );
    }

    if (!response.ok) {
      throw new Error(
        `Video status request failed with HTTP ${response.status}.`
      );
    }

    const status =
      typeof data.status === "string" ? data.status.toLowerCase() : "";

    if (
      status === "completed" ||
      status === "complete" ||
      status === "succeeded" ||
      status === "success"
    ) {
      return data;
    }

    if (
      status === "failed" ||
      status === "error" ||
      status === "cancelled" ||
      status === "canceled"
    ) {
      const errorObject =
        typeof data.error === "object" && data.error !== null
          ? (data.error as Record<string, unknown>)
          : null;
      const message =
        typeof data.error === "string" && data.error.trim()
          ? data.error
          : typeof errorObject?.message === "string" && errorObject.message.trim()
          ? errorObject.message
          : typeof data.fail_reason === "string" && data.fail_reason.trim()
          ? data.fail_reason
          : typeof data.detail === "string" && data.detail.trim()
          ? data.detail
          : typeof data.message === "string" && data.message.trim()
          ? data.message
          : "Video generation failed.";
      throw new Error(message);
    }

    await new Promise((resolve) => setTimeout(resolve, 10000));
  }

  throw new Error("Video generation timed out. Please try again.");
}

function extractVideoUrl(result: JsonObject): string | null {
  if (Array.isArray(result.urls)) {
    for (const item of result.urls) {
      if (typeof item === "string" && item.length > 0) return item;
    }
  }

  const directCandidates: unknown[] = [
    result.video_url,
    result.url,
    result.download_url,
    result.output,
  ];
  for (const candidate of directCandidates) {
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }

  const video =
    typeof result.video === "object" && result.video !== null
      ? (result.video as Record<string, unknown>)
      : null;
  if (video) {
    for (const candidate of [video.url, video.video_url, video.download_url]) {
      if (typeof candidate === "string" && candidate.length > 0) return candidate;
    }
  }

  const output = Array.isArray(result.output) ? result.output : null;
  if (output) {
    for (const item of output) {
      if (typeof item === "string" && item.length > 0) return item;
      if (typeof item === "object" && item !== null) {
        const obj = item as Record<string, unknown>;
        for (const candidate of [obj.url, obj.video_url, obj.download_url]) {
          if (typeof candidate === "string" && candidate.length > 0) return candidate;
        }
      }
    }
  }

  return null;
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedUser(request, {
    routeName: "generate-reel",
    maxRequests: 20,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const rawBody: unknown = await request.json().catch(() => null);
  const parsedBody = generateReelSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      { success: false, error: "A valid creative plan and reel scene are required." },
      { status: 400 }
    );
  }

  const body = parsedBody.data as GenerateReelRequest;
  const requestedScene: SimplifiedScene = {
    scene: parsedBody.data.scene.scene,
    description: parsedBody.data.scene.description,
    duration: parsedBody.data.scene.duration,
  };

  const creditRes = await checkAndDeductCredits({
    userId: auth.user.id,
    cost: REEL_CREDITS_COST,
    endpoint: "/api/generate-reel",
    provider: "openrouter_video",
  });
  if (!creditRes.ok) return creditRes.response;

  try {
    const reelDuration: "15" | "30" =
      body.reelDuration === "30" ? "30" : "15";
    const aspectRatio: SupportedAspectRatio =
      body.aspectRatio && ["1:1", "9:16", "16:9", "4:5"].includes(body.aspectRatio)
        ? body.aspectRatio
        : "9:16";

    const sceneNumber = Number(requestedScene.scene);
    const detailedScene = findDetailedScene(body.plan, requestedScene);
    const previousScene = findPreviousScene(body.plan, sceneNumber);

    const voiceEnabled =
      typeof body.voiceAndDialogueEnabled === "boolean"
        ? body.voiceAndDialogueEnabled
        : body.plan.reelProduction?.voiceAndDialogueToggleState !== "DISABLED" &&
          detailedScene.voiceAndDialogueStatus !== "OFF";

    const referenceImageUrl =
      body.referenceImageUrl ||
      body.plan.reelProduction?.referenceAssets?.find(
        (a) => a.lockAcrossRuns && a.kind !== "style_example" && typeof a.url === "string"
      )?.url ||
      null;

    const hasReferenceImage = Boolean(body.hasReferenceImage || referenceImageUrl);
    const previousFrameUrl =
      typeof body.previousFrameUrl === "string" && body.previousFrameUrl.length > 0
        ? body.previousFrameUrl
        : null;

    const prompt = buildScenePrompt({
      plan: body.plan,
      scene: detailedScene,
      previousScene,
      reelDuration,
      aspectRatio,
      hasReferenceImage,
      hasPreviousFrame: Boolean(previousFrameUrl),
      voiceEnabled,
    });

    const apiKey = getOpenRouterApiKey();
    let jobId: string;
    let result: JsonObject;

    try {
      jobId = await createVideoJob({
        apiKey,
        prompt,
        aspectRatio,
        previousFrameUrl,
        referenceImageUrl,
        generateAudio: voiceEnabled,
      });
      result = await waitForVideoJob(apiKey, jobId);
    } catch (firstErr) {
      const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (/copyright/i.test(firstMsg)) {
        const safeSubject = sanitizePromptText(
          body.plan.originalRequest || body.plan.concept || body.plan.title || "original friendly cartoon animal character"
        );
        const safeSceneDesc = sanitizePromptText(
          detailedScene.description || detailedScene.generationPrompt || "playful animated adventure scene"
        );
        const fallbackPrompt = [
          `Create an original ${reelDuration}-second animated short clip (${aspectRatio}) featuring an original, completely non-copyrighted character based on: ${safeSubject}.`,
          `Scene ${sceneNumber} action: ${safeSceneDesc}.`,
          `Style: vibrant 3D stylized animation, expressive movement, clean original character design with no masks, logos, belt letters, or trademarked superhero/cartoon traits.`,
          voiceEnabled
            ? `Dialogue/VO: ${sanitizePromptText(detailedScene.narrationOrOverlayText || detailedScene.dialogue || "")}`
            : "Audio: ambient sound effects and upbeat background music only, no spoken dialogue.",
        ].join("\n");

        jobId = await createVideoJob({
          apiKey,
          prompt: fallbackPrompt,
          aspectRatio,
          previousFrameUrl: null,
          referenceImageUrl: null,
          generateAudio: voiceEnabled,
        });
        result = await waitForVideoJob(apiKey, jobId);
      } else {
        throw firstErr;
      }
    }
    const videoUrl = extractVideoUrl(result);

    if (!videoUrl) {
      throw new Error(
        "Video generation completed, but no playable video URL was returned."
      );
    }

    return NextResponse.json({
      success: true,
      provider: "openrouter",
      model: process.env.OPENROUTER_VIDEO_MODEL || DEFAULT_VIDEO_MODEL,
      jobId,
      scene: sceneNumber,
      aspectRatio,
      scenePlan: detailedScene,
      video: {
        uri: videoUrl,
        url: videoUrl,
        available: true,
      },
      message: "Reel scene generated successfully.",
    });
  } catch (error) {
    console.error("[Postoll] Generate reel error:", error);
    try {
      await refundCredits({
        userId: auth.user.id,
        amount: REEL_CREDITS_COST,
        endpoint: "/api/generate-reel",
        provider: "openrouter_video",
        reason: "Video generation failed",
      });
    } catch (refundErr) {
      console.error("[Postoll] Reel refund error:", refundErr);
    }
    return NextResponse.json(
      {
        success: false,
        error: "Unable to generate reel scene.",
      },
      { status: 500 }
    );
  }
}