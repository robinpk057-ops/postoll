// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import {
  checkAndDeductCredits,
  CREDIT_COSTS,
  logApiCost,
  refundCredits,
} from "@/lib/billing/credits";

type ContentType = "post" | "reel";
type ReelDuration = "15" | "30" | null;

type OpenRouterContentPart = {
  type?: string;
  text?: string;
};

type OpenRouterResponse = {
  id?: string;
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      role?: string;
      content?: string | OpenRouterContentPart[] | null;
    };
  }>;
  error?: {
    message?: string;
    code?: string | number;
  };
};

type ReelScene = {
  scene: number;
  scenePurpose: string;
  storyBeat: string;
  description: string;
  duration: string;
  generationUnit: number;
  shotType: string;
  camera: string;
  cameraMovement: string;
  composition: string;
  environment: string;
  characters: unknown[];
  characterAction: string;
  importantObjects: unknown[];
  lighting: string;
  mood: string;
  audio: string;
  musicMoment: string;
  soundEffects: string[];
  dialogue: string;
  voiceover: string;
  continuityFromPrevious: string;
  continuityToNext: string;
  startState: string;
  endState: string;
  transition: string;
  visualPriority: string;
  generationPrompt: string;
  negativePrompt: string;
};

type ReelProduction = {
  required: boolean;
  duration: ReelDuration;
  targetGenerationResolution: string;
  generationUnitDuration: string;
  generationStrategy: string;
  script: Record<string, unknown>;
  hook: string;
  storyPremise: string;
  emotionalProgression: string;
  beginning: string;
  middle: string;
  ending: string;
  finalPayoff: string;
  characterBible: unknown[];
  environmentBible: {
    primaryEnvironment: string;
    stableElements: string[];
    variableElements: string[];
    intentionalChanges: string[];
  };
  objectBible: unknown[];
  cinematographyBible: {
    visualStyle: string;
    realism: string;
    lensCharacter: string;
    cameraLanguage: string;
    cameraMovement: string;
    shotLanguage: string;
    depthOfField: string;
    lightingLanguage: string;
    colorGrade: string;
    motionLanguage: string;
  };
  audioBible: {
    musicStyle: string;
    instrumentation: string;
    tempo: string;
    emotionalTone: string;
    ambientSound: string;
    soundEffects: string[];
    dialogueStyle: string;
    musicProgression: string;
    audioContinuity: string;
  };
  continuityRules: {
    character: string[];
    environment: string[];
    objects: string[];
    lighting: string[];
    time: string[];
    camera: string[];
    action: string[];
    emotion: string[];
    audio: string[];
    color: string[];
    allowedChanges: string[];
  };
  referenceAssets: unknown[];
  scenes: ReelScene[];
};

const generatePlanBodySchema = z
  .object({
    idea: z.string().trim().min(1).max(2000),
    type: z.enum(["post", "reel"]).optional(),
    contentTypes: z.array(z.enum(["post", "reel"])).min(1).max(2).optional(),
    reelDuration: z.enum(["15", "30"]).nullable().optional(),
  })
  .strict();

type GeneratePlanParsed = z.infer<typeof generatePlanBodySchema>;

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_PLAN_MODEL = "google/gemini-2.5-flash-lite";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getOpenRouterApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not configured. Add it to .env.local."
    );
  }
  return apiKey;
}

function getPlanModel(): string {
  return process.env.OPENROUTER_PLAN_MODEL?.trim() || DEFAULT_PLAN_MODEL;
}

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeContentTypes(body: GeneratePlanParsed): ContentType[] {
  if (Array.isArray(body.contentTypes) && body.contentTypes.length > 0) {
    return Array.from(new Set(body.contentTypes));
  }
  if (body.type === "reel") {
    return ["reel"];
  }
  return ["post"];
}

function getReelDuration(
  body: GeneratePlanParsed,
  contentTypes: ContentType[]
): ReelDuration {
  if (!contentTypes.includes("reel")) {
    return null;
  }
  return body.reelDuration === "30" ? "30" : "15";
}

function getGenerationUnits(duration: ReelDuration): number {
  return duration === "30" ? 4 : 2;
}

function getMessageText(data: OpenRouterResponse): string {
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => part.text ?? "")
      .join("")
      .trim();
  }
  return "";
}

function cleanJsonText(text: string): string {
  let cleaned = text.trim();
  cleaned = cleaned
    .replace(/^```json/i, "")
    .replace(/^```/i, "")
    .replace(/```$/i, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");

  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

function parseJsonResponse(text: string, stageName: string): Record<string, unknown> {
  const cleaned = cleanJsonText(text);
  try {
    const parsed: unknown = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new Error("Root JSON value is not an object");
  } catch {
    throw new Error(`${stageName} returned invalid JSON.`);
  }
}

async function callOpenRouter(
  apiKey: string,
  model: string,
  stageName: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ rawText: string; model: string }> {
  let lastError = "";
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45_000);

      const response = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
          "X-Title": "Postoll",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.25,
          max_tokens: stageName === "STAGE 1" ? 4096 : 6144,
          response_format: { type: "json_object" },
        }),
        signal: controller.signal,
      });

      clearTimeout(timeout);
      const responseText = await response.text();

      if (!response.ok) {
        lastError = `${stageName} -> HTTP ${response.status}: ${responseText.slice(0, 500)}`;
        if (response.status === 408 || response.status === 429 || response.status >= 500) {
          await sleep(1000 * attempt);
          continue;
        }
        throw new Error(lastError);
      }

      let data: OpenRouterResponse;
      try {
        data = JSON.parse(responseText) as OpenRouterResponse;
      } catch {
        lastError = `${stageName} returned invalid OpenRouter API JSON.`;
        await sleep(1000 * attempt);
        continue;
      }

      if (data.error?.message) {
        lastError = `${stageName} OpenRouter error: ${data.error.message}`;
        await sleep(1000 * attempt);
        continue;
      }

      const rawText = getMessageText(data);
      if (!rawText) {
        lastError = `${stageName} returned no message content.`;
        await sleep(1000 * attempt);
        continue;
      }

      const cleaned = cleanJsonText(rawText);
      JSON.parse(cleaned);

      return {
        rawText: cleaned,
        model: data.model || model,
      };
    } catch (error) {
      lastError =
        error instanceof Error && error.name === "AbortError"
          ? `${stageName} timed out after 45 seconds.`
          : error instanceof Error
          ? error.message
          : String(error);

      if (attempt < maxAttempts) {
        await sleep(1000 * attempt);
      }
    }
  }

  throw new Error(`${stageName} failed: ${lastError}`);
}

function buildStage1SystemPrompt(): string {
  return `You are Postoll's senior creative director, advertising strategist, screenwriter, and commercial film director.
Transform the user's idea into a MASTER CREATIVE PLAN and REAL REEL SCRIPT.
Return ONLY valid JSON with no markdown, code fences, or extra text.
Keep characters visually consistent across scenes and clearly state when narration/dialogue is absent.`;
}

function buildStage1UserPrompt(
  idea: string,
  contentTypes: ContentType[],
  reelDuration: ReelDuration
): string {
  const needsPost = contentTypes.includes("post");
  const needsReel = contentTypes.includes("reel");

  return `USER IDEA:
${idea}

CONTENT TYPES: ${contentTypes.join(", ")}
POST REQUIRED: ${needsPost ? "YES" : "NO"}
REEL REQUIRED: ${needsReel ? "YES" : "NO"}
REEL DURATION: ${reelDuration ?? "NOT APPLICABLE"}

Return JSON with keys:
originalRequest, title, concept, creativeIntent, caption, hashtags,
visualStrategy, textStrategy, brandingStrategy, imageDirection, avoid,
reelMaster (required, duration, title, format, totalDuration, hook, voiceover, dialogue, fullNarration, beginning, middle, ending, finalPayoff, emotionalArc, pacing, scriptNotes, storyPremise, emotionalProgression, characterBible).
fullNarration must never be empty.`;
}

function buildStage2SystemPrompt(): string {
  return `You are Postoll's senior cinematographer, AI video production planner, and continuity supervisor.
Convert the MASTER REEL SCRIPT into a continuous multi-scene production plan preserving character, wardrobe, environment, lighting, and camera continuity.
Return ONLY valid JSON with no markdown or extra commentary.`;
}

function buildStage2UserPrompt(
  idea: string,
  reelDuration: "15" | "30",
  master: Record<string, unknown>
): string {
  const generationUnits = getGenerationUnits(reelDuration);
  const masterScript = asObject(master.reelMaster);

  return `ORIGINAL IDEA: ${idea}
REEL DURATION: ${reelDuration} seconds
EXACT SCENE COUNT: ${generationUnits}

MASTER REEL SCRIPT:
${JSON.stringify(masterScript)}

Return JSON:
{
  "reelProduction": {
    "required": true,
    "duration": "${reelDuration}",
    "targetGenerationResolution": "1080p",
    "generationUnitDuration": "8 seconds",
    "generationStrategy": "",
    "script": {},
    "hook": "",
    "storyPremise": "",
    "emotionalProgression": "",
    "beginning": "",
    "middle": "",
    "ending": "",
    "finalPayoff": "",
    "characterBible": [],
    "environmentBible": { "primaryEnvironment": "", "stableElements": [], "variableElements": [], "intentionalChanges": [] },
    "objectBible": [],
    "cinematographyBible": { "visualStyle": "", "realism": "", "lensCharacter": "", "cameraLanguage": "", "cameraMovement": "", "shotLanguage": "", "depthOfField": "", "lightingLanguage": "", "colorGrade": "", "motionLanguage": "" },
    "audioBible": { "musicStyle": "", "instrumentation": "", "tempo": "", "emotionalTone": "", "ambientSound": "", "soundEffects": [], "dialogueStyle": "", "musicProgression": "", "audioContinuity": "" },
    "continuityRules": { "character": [], "environment": [], "objects": [], "lighting": [], "time": [], "camera": [], "action": [], "emotion": [], "audio": [], "color": [], "allowedChanges": [] },
    "referenceAssets": [],
    "scenes": [
      {
        "scene": 1,
        "scenePurpose": "",
        "storyBeat": "",
        "description": "",
        "duration": "8 seconds",
        "generationUnit": 1,
        "shotType": "",
        "camera": "",
        "cameraMovement": "",
        "composition": "",
        "environment": "",
        "characters": [],
        "characterAction": "",
        "importantObjects": [],
        "lighting": "",
        "mood": "",
        "audio": "",
        "musicMoment": "",
        "soundEffects": [],
        "dialogue": "",
        "voiceover": "",
        "continuityFromPrevious": "",
        "continuityToNext": "",
        "startState": "",
        "endState": "",
        "transition": "",
        "visualPriority": "",
        "generationPrompt": "",
        "negativePrompt": ""
      }
    ]
  }
}`;
}

function createEmptyVisualStrategy() {
  return {
    subjectType: "",
    mainSubject: "",
    secondarySubjects: [] as string[],
    environment: "",
    action: "",
    mood: "",
    visualStyle: "",
    lighting: "",
    composition: "",
    camera: "",
    colorDirection: "",
  };
}

function createEmptyTextStrategy() {
  return {
    textRequired: false,
    reason: "",
    requestedText: "",
    placement: "",
    style: "",
  };
}

function createEmptyBrandingStrategy() {
  return {
    brandMentioned: false,
    brandName: "",
    logoRequired: false,
  };
}

function createEmptyReelProduction(duration: ReelDuration): ReelProduction {
  return {
    required: Boolean(duration),
    duration,
    targetGenerationResolution: "1080p",
    generationUnitDuration: "8 seconds",
    generationStrategy:
      "Hybrid hero clip + reference-locked visual continuity across scenes.",
    script: {
      title: "",
      format: "cinematic social media reel",
      totalDuration: duration ? `${duration} seconds` : "",
      hook: "",
      voiceover: "",
      dialogue: "",
      fullNarration: "",
      beginning: "",
      middle: "",
      ending: "",
      finalPayoff: "",
      emotionalArc: "",
      pacing: "",
      scriptNotes: "",
    },
    hook: "",
    storyPremise: "",
    emotionalProgression: "",
    beginning: "",
    middle: "",
    ending: "",
    finalPayoff: "",
    characterBible: [],
    environmentBible: {
      primaryEnvironment: "",
      stableElements: [],
      variableElements: [],
      intentionalChanges: [],
    },
    objectBible: [],
    cinematographyBible: {
      visualStyle: "",
      realism: "",
      lensCharacter: "",
      cameraLanguage: "",
      cameraMovement: "",
      shotLanguage: "",
      depthOfField: "",
      lightingLanguage: "",
      colorGrade: "",
      motionLanguage: "",
    },
    audioBible: {
      musicStyle: "",
      instrumentation: "",
      tempo: "",
      emotionalTone: "",
      ambientSound: "",
      soundEffects: [],
      dialogueStyle: "",
      musicProgression: "",
      audioContinuity: "",
    },
    continuityRules: {
      character: [],
      environment: [],
      objects: [],
      lighting: [],
      time: [],
      camera: [],
      action: [],
      emotion: [],
      audio: [],
      color: [],
      allowedChanges: [],
    },
    referenceAssets: [],
    scenes: [],
  };
}

function repairMasterScript(
  master: Record<string, unknown>,
  idea: string,
  duration: ReelDuration
): Record<string, unknown> {
  const reel = asObject(master.reelMaster);

  master.originalRequest = asString(master.originalRequest) || idea;
  master.title = asString(master.title) || "Postoll Creative Plan";
  master.concept = asString(master.concept) || idea;
  master.creativeIntent =
    asString(master.creativeIntent) ||
    "Create an engaging professional social-media creative.";

  if (!Array.isArray(master.hashtags)) master.hashtags = [];
  if (!Array.isArray(master.avoid)) master.avoid = [];
  if (!master.visualStrategy || typeof master.visualStrategy !== "object") {
    master.visualStrategy = createEmptyVisualStrategy();
  }
  if (!master.textStrategy || typeof master.textStrategy !== "object") {
    master.textStrategy = createEmptyTextStrategy();
  }
  if (!master.brandingStrategy || typeof master.brandingStrategy !== "object") {
    master.brandingStrategy = createEmptyBrandingStrategy();
  }

  master.imageDirection =
    asString(master.imageDirection) ||
    "Create a polished professional social-media visual based directly on the user's idea.";

  if (duration) {
    reel.title = asString(reel.title) || asString(master.title) || "Cinematic Reel";
    reel.format = asString(reel.format) || "cinematic social media reel";
    reel.totalDuration = asString(reel.totalDuration) || `${duration} seconds`;
    reel.fullNarration =
      asString(reel.fullNarration) ||
      "No spoken narration. The story is communicated through visual action, character performance, music and environmental sound.";
    reel.voiceover =
      asString(reel.voiceover) ||
      "No voiceover. Visual storytelling carries the narrative.";
    reel.dialogue = asString(reel.dialogue) || "No spoken dialogue.";
    reel.hook = asString(reel.hook) || "Open immediately with the strongest visual moment.";
    reel.beginning =
      asString(reel.beginning) || "Establish the characters, location and central action.";
    reel.middle =
      asString(reel.middle) || "Develop the action and build visual momentum.";
    reel.ending =
      asString(reel.ending) || "Resolve the central action with a memorable cinematic moment.";
    reel.finalPayoff =
      asString(reel.finalPayoff) || "End on the strongest memorable visual beat.";
    reel.emotionalArc =
      asString(reel.emotionalArc) ||
      "Build from immediate visual interest toward an emotionally satisfying payoff.";
    reel.pacing =
      asString(reel.pacing) ||
      "Immediate hook, escalating action, controlled progression and strong final payoff.";
    reel.scriptNotes =
      asString(reel.scriptNotes) ||
      "Maintain exact character, environment, lighting, camera and object continuity.";
    if (!Array.isArray(reel.characterBible)) reel.characterBible = [];
    master.reelMaster = reel;
  }

  return master;
}

function repairReelProduction(
  stage2: Record<string, unknown>,
  master: Record<string, unknown>,
  duration: "15" | "30"
): ReelProduction {
  const defaults = createEmptyReelProduction(duration);
  const received = asObject(stage2.reelProduction);

  const reel: ReelProduction = {
    ...defaults,
    ...(received as Partial<ReelProduction>),
  };

  const masterScript = asObject(master.reelMaster);

  reel.required = true;
  reel.duration = duration;
  reel.targetGenerationResolution = "1080p";
  reel.generationUnitDuration = "8 seconds";
  reel.generationStrategy =
    asString(reel.generationStrategy) || defaults.generationStrategy;

  reel.script = {
    ...defaults.script,
    ...masterScript,
    ...asObject(reel.script),
  };

  reel.hook = asString(reel.hook) || asString(masterScript.hook);
  reel.storyPremise =
    asString(reel.storyPremise) || asString(masterScript.storyPremise);
  reel.emotionalProgression =
    asString(reel.emotionalProgression) ||
    asString(masterScript.emotionalProgression);
  reel.beginning = asString(reel.beginning) || asString(masterScript.beginning);
  reel.middle = asString(reel.middle) || asString(masterScript.middle);
  reel.ending = asString(reel.ending) || asString(masterScript.ending);
  reel.finalPayoff =
    asString(reel.finalPayoff) || asString(masterScript.finalPayoff);

  if (!Array.isArray(reel.characterBible)) reel.characterBible = [];
  if (!Array.isArray(reel.objectBible)) reel.objectBible = [];
  if (!Array.isArray(reel.referenceAssets)) reel.referenceAssets = [];
  if (!Array.isArray(reel.scenes)) reel.scenes = [];

  reel.environmentBible = {
    ...defaults.environmentBible,
    ...(asObject(reel.environmentBible) as Partial<ReelProduction["environmentBible"]>),
  };
  reel.cinematographyBible = {
    ...defaults.cinematographyBible,
    ...(asObject(reel.cinematographyBible) as Partial<ReelProduction["cinematographyBible"]>),
  };
  reel.audioBible = {
    ...defaults.audioBible,
    ...(asObject(reel.audioBible) as Partial<ReelProduction["audioBible"]>),
  };
  reel.continuityRules = {
    ...defaults.continuityRules,
    ...(asObject(reel.continuityRules) as Partial<ReelProduction["continuityRules"]>),
  };

  reel.script.fullNarration =
    asString(reel.script.fullNarration) ||
    asString(masterScript.fullNarration) ||
    "No spoken narration. The story is communicated through visual action, character performance, music and environmental sound.";

  return reel;
}

function repairScenes(scenes: unknown[], generationUnits: number): ReelScene[] {
  const repaired: ReelScene[] = [];

  for (let index = 0; index < generationUnits; index++) {
    const item = asObject(scenes[index]);

    const scene: ReelScene = {
      scene: typeof item.scene === "number" ? item.scene : index + 1,
      scenePurpose:
        asString(item.scenePurpose) ||
        `Continue the reel story in generation unit ${index + 1}.`,
      storyBeat: asString(item.storyBeat) || `Story beat ${index + 1}.`,
      description:
        asString(item.description) ||
        "Cinematic continuation of the established story.",
      duration: asString(item.duration) || "8 seconds",
      generationUnit:
        typeof item.generationUnit === "number" ? item.generationUnit : index + 1,
      shotType: asString(item.shotType) || "cinematic medium-wide shot",
      camera: asString(item.camera) || "cinematic digital cinema camera",
      cameraMovement:
        asString(item.cameraMovement) || "smooth controlled cinematic movement",
      composition:
        asString(item.composition) || "subject-focused cinematic composition",
      environment:
        asString(item.environment) || "consistent established story environment",
      characters: Array.isArray(item.characters) ? item.characters : [],
      characterAction:
        asString(item.characterAction) || "Continue the established action naturally.",
      importantObjects: Array.isArray(item.importantObjects)
        ? item.importantObjects
        : [],
      lighting:
        asString(item.lighting) || "Maintain established cinematic lighting.",
      mood: asString(item.mood) || "cinematic and emotionally engaging",
      audio:
        asString(item.audio) || "Natural environmental sound with continuous music.",
      musicMoment:
        asString(item.musicMoment) || "Continue the established music.",
      soundEffects: Array.isArray(item.soundEffects)
        ? item.soundEffects.map((s) => String(s))
        : [],
      dialogue: asString(item.dialogue),
      voiceover: asString(item.voiceover),
      continuityFromPrevious:
        asString(item.continuityFromPrevious) ||
        (index === 0
          ? "Opening state establishes the film."
          : "Continue directly from the previous scene's end state."),
      continuityToNext:
        asString(item.continuityToNext) ||
        (index === generationUnits - 1
          ? "End on the final payoff state."
          : "End in a state that can continue naturally into the next generation unit."),
      startState:
        asString(item.startState) ||
        "Begin from the established visual continuity.",
      endState:
        asString(item.endState) ||
        "End in a visually clear state that can connect to the next generation unit.",
      transition: asString(item.transition) || "Natural cinematic continuation.",
      visualPriority:
        asString(item.visualPriority) || "Character action and story clarity.",
      generationPrompt:
        asString(item.generationPrompt) ||
        "Generate a cinematic continuation of the established story while preserving exact character identity, clothing, environment, lighting, camera language and object continuity.",
      negativePrompt:
        asString(item.negativePrompt) ||
        "No random characters, no duplicate people, no extra people, no extra limbs, no distorted faces, no face changes, no clothing changes, no hairstyle changes, no environment changes, no random objects, no text, no subtitles, no logo, no watermark, no broken physics, no unnatural movement.",
    };

    repaired.push(scene);
  }

  return repaired;
}

function validateStage1(master: Record<string, unknown>, needsReel: boolean) {
  if (!needsReel) return;
  const reel = asObject(master.reelMaster);
  const requiredFields = [
    "title",
    "hook",
    "beginning",
    "middle",
    "ending",
    "finalPayoff",
    "fullNarration",
  ];
  for (const field of requiredFields) {
    if (!asString(reel[field])) {
      throw new Error(`Stage 1 returned an incomplete reel script: ${field}`);
    }
  }
}

function validateStage2(reel: ReelProduction, generationUnits: number) {
  const scenes = Array.isArray(reel.scenes) ? reel.scenes : [];
  if (scenes.length !== generationUnits) {
    throw new Error(
      `Stage 2 returned ${scenes.length} scenes, but ${generationUnits} generation units are required.`
    );
  }

  for (let index = 0; index < generationUnits; index++) {
    const scene = scenes[index];
    const requiredFields = [
      "description",
      "startState",
      "endState",
      "generationPrompt",
      "negativePrompt",
      "continuityFromPrevious",
      "continuityToNext",
    ] as const;

    for (const field of requiredFields) {
      if (!asString(scene[field])) {
        throw new Error(`Stage 2 scene ${index + 1} is missing ${field}.`);
      }
    }
  }
}

function createTopLevelScenes(reel: ReelProduction) {
  return reel.scenes.map((scene, index) => ({
    scene: typeof scene.scene === "number" ? scene.scene : index + 1,
    description: asString(scene.description),
    duration: asString(scene.duration) || "8 seconds",
    generationUnit:
      typeof scene.generationUnit === "number" ? scene.generationUnit : index + 1,
  }));
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedUser(request, {
    routeName: "generate-plan",
    maxRequests: 20,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const creditCost = CREDIT_COSTS.storyboard;
  const deducted = await checkAndDeductCredits({
    userId: auth.user.id,
    cost: creditCost,
    endpoint: "/api/generate-plan",
    provider: "openrouter",
    estimatedCostUsd: 0.005,
  });
  if (!deducted.ok) return deducted.response;

  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = generatePlanBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/generate-plan",
        provider: "openrouter",
        reason: "Invalid request payload",
      });
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const idea = body.idea;
    const contentTypes = normalizeContentTypes(body);
    const reelDuration = getReelDuration(body, contentTypes);
    const needsReel = contentTypes.includes("reel");
    const apiKey = getOpenRouterApiKey();
    const model = getPlanModel();

    const stage1 = await callOpenRouter(
      apiKey,
      model,
      "STAGE 1",
      buildStage1SystemPrompt(),
      buildStage1UserPrompt(idea, contentTypes, reelDuration)
    );

    let masterPlan = parseJsonResponse(stage1.rawText, "STAGE 1");
    masterPlan = repairMasterScript(masterPlan, idea, reelDuration);
    validateStage1(masterPlan, needsReel);

    await logApiCost({
      userId: auth.user.id,
      provider: `openrouter:${stage1.model}`,
      endpoint: "/api/generate-plan:stage1",
      estimatedCostUsd: 0.002,
      creditsCharged: 0,
      metadata: { stage: "stage1", needsReel },
    });

    let finalReelProduction: ReelProduction = createEmptyReelProduction(reelDuration);

    if (needsReel && reelDuration) {
      const stage2 = await callOpenRouter(
        apiKey,
        model,
        "STAGE 2",
        buildStage2SystemPrompt(),
        buildStage2UserPrompt(idea, reelDuration, masterPlan)
      );

      const stage2Plan = parseJsonResponse(stage2.rawText, "STAGE 2");
      finalReelProduction = repairReelProduction(stage2Plan, masterPlan, reelDuration);
      const generationUnits = getGenerationUnits(reelDuration);
      finalReelProduction.scenes = repairScenes(
        finalReelProduction.scenes,
        generationUnits
      );
      validateStage2(finalReelProduction, generationUnits);

      await logApiCost({
        userId: auth.user.id,
        provider: `openrouter:${stage2.model}`,
        endpoint: "/api/generate-plan:stage2",
        estimatedCostUsd: 0.003,
        creditsCharged: 0,
        metadata: { stage: "stage2", scenes: generationUnits },
      });
    }

    const plan: Record<string, unknown> = {
      originalRequest: idea,
      title: asString(masterPlan.title) || "Postoll Creative Plan",
      concept: asString(masterPlan.concept) || idea,
      creativeIntent:
        asString(masterPlan.creativeIntent) ||
        "Create an engaging professional social-media creative.",
      caption: asString(masterPlan.caption),
      hashtags: Array.isArray(masterPlan.hashtags) ? masterPlan.hashtags : [],
      visualStrategy: masterPlan.visualStrategy || createEmptyVisualStrategy(),
      textStrategy: masterPlan.textStrategy || createEmptyTextStrategy(),
      brandingStrategy: masterPlan.brandingStrategy || createEmptyBrandingStrategy(),
      imageDirection:
        asString(masterPlan.imageDirection) ||
        "Create a polished professional social-media visual based directly on the user's idea.",
      avoid: Array.isArray(masterPlan.avoid) ? masterPlan.avoid : [],
      reelProduction: finalReelProduction,
      scenes: createTopLevelScenes(finalReelProduction),
    };

    if (!needsReel) {
      plan.reelProduction = createEmptyReelProduction(null);
      plan.scenes = [];
    }

    return NextResponse.json({
      success: true,
      plan,
      contentTypes,
      reelDuration,
      model,
      pipeline: needsReel ? "2-stage" : "1-stage",
      stages: needsReel
        ? {
            stage1: "master creative plan + real reel script",
            stage2: "detailed cinematic production scenes",
          }
        : {
            stage1: "master creative plan",
          },
    });
  } catch (error) {
    await refundCredits({
      userId: auth.user.id,
      amount: creditCost,
      endpoint: "/api/generate-plan",
      provider: "openrouter",
      reason: error instanceof Error ? error.message : "Plan generation failed",
    });

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to generate content plan.",
      },
      { status: 500 }
    );
  }
}
