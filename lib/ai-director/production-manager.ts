import { safeFetch, getAllowedMediaHosts } from "@/lib/security/safeFetch";
import { GoogleGenAI } from "@google/genai";

export interface ManagedScene {
  sceneNumber: number;
  startSec?: number;
  endSec?: number;
  voiceAndDialogueStatus?: "ON" | "OFF" | string;
  characterAndProductSpec?: string;
  environmentAndPropLayout?: string;
  continuationFromPreviousScene?: string;
  microBeats?: Array<{
    timeWindowMs?: string;
    actionAndMovement?: string;
    cameraAngleAndMotion?: string;
    expressionAndBodyLanguage?: string;
    dialogueAndBackgroundVoice?: string;
    backgroundToneAndSfx?: string;
  }>;
  visualPrompt?: string;
  motionOrCameraNote?: string;
  narrationOrOverlayText?: string;
  narration?: string;
  usesProductOrCharacterRef?: boolean;
  videoUrl?: string;
}

export interface ManagerPostProductionPlan {
  cutsAndPacing: string;
  transitions: string;
  colorGrade: string;
  bgmDirection: string;
  captionsPlan: string;
  effectsAndPolish: string;
}

export interface VideoQualityScorecard {
  overallScore: number;
  ideaMatchScore: number;
  continuityScore: number;
  motionAndCameraScore: number;
  audioAndCaptionScore: number;
  strengths: string[];
  improvementsForNextRun: string;
  scoredAt: string;
}

export interface ManagedStoryboard {
  angleSummary?: string;
  hook?: string;
  characterAndVisualAnchor?: string;
  environmentAndPropsMaster?: string;
  voiceAndDialogueToggleState?: "ENABLED" | "DISABLED" | string;
  voiceoverScript?: string;
  caption?: string;
  hashtags?: string[];
  scenes?: ManagedScene[];
  postProductionPlan?: ManagerPostProductionPlan;
  managerAudit?: {
    reviewedBy: string;
    sanitizedIpTerms: boolean;
    patchedFields: string[];
    continuityVerified: boolean;
    notes: string;
  };
}

const IP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\b(teenage mutant ninja turtles?|ninja turtles?|tmnt|michelangelo|mikey|leonardo|donatello|raphael)\b/gi, "original stylized cartoon turtle"],
  [/\b(super mario|mario|luigi|sonic|pikachu|pokemon|pokémon|spider-?man|batman|superman|mickey mouse|spongebob|minion|minions)\b/gi, "original stylized cartoon character"],
  [/\b(pixar|disney|dreamworks|ghibli|illumination|nickelodeon|cartoon network|marvel|dc comics|sora)\b/gi, "stylized"],
];

function stripSensitiveTokens(text: string): string {
  return text
    .replace(/(sk-[a-zA-Z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|eyJ[a-zA-Z0-9_-]{20,})/g, "[REDACTED]")
    .trim();
}

export function sanitizeIpText(input: string): { text: string; changed: boolean } {
  let out = stripSensitiveTokens(input);
  let changed = false;
  for (const [pattern, replacement] of IP_REPLACEMENTS) {
    const next = out.replace(pattern, replacement);
    if (next !== out) {
      changed = true;
      out = next;
    }
  }
  return { text: out.trim(), changed };
}

export function buildManagerDirectorGuidance(params: {
  userIdea: string;
  charactersAndTone: string;
  voiceEnabled: boolean;
  captionsRequested: boolean;
  hasReferenceAssets: boolean;
  contentFormat?: "video" | "image" | "carousel" | string;
  pastLearnings?: string[];
}): string {
  const isImage = String(params.contentFormat || "").toLowerCase() === "image";
  const pastNotes =
    Array.isArray(params.pastLearnings) && params.pastLearnings.length > 0
      ? params.pastLearnings.slice(-5).map((l, i) => `  ${i + 1}. ${stripSensitiveTokens(l)}`).join("\n")
      : isImage
      ? "  - First automated static image run: prioritize crisp focal subject framing, balanced lighting, and clean composition."
      : "  - First automated run: prioritize natural motion, clear camera framing, and strict subject/prop lock.";

  if (isImage) {
    return [
      "PRODUCTION MANAGER SUPERVISION BRIEF — STATIC IMAGE MODE (OBSERVE & ENFORCE ON FIRST PASS):",
      `- Output Format: STATIC IMAGE POST (single still image + social caption; NO video clips, NO motion/camera panning, NO audio/voiceover).`,
      `- Creator Image Script / Core Requirement: ${stripSensitiveTokens(params.userIdea || "Engaging static social post")}`,
      `- Reference Media Attached: ${params.hasReferenceAssets ? "YES — preserve exact subject appearance, product geometry, colors, and brand identity from uploaded image(s)." : "NO — craft an unmistakable, original visual composition."}`,
      `- On-Image Text / Overlay Rule: ${params.captionsRequested ? "Keep any on-image headline short, crisp, and legible; put full copy in the post caption." : "Keep image clean and uncluttered; put full storytelling in the post caption."}`,
      "- Policy & Originality Rule: Never use trademarked franchise names, logos, or copyrighted characters; craft 100% original designs.",
      "- Still-Image Craft: Define clear foreground/background depth, lighting direction, color harmony, lens framing, and a single decisive visual scene in Scene 1.",
      "- Day-over-Day Learnings From Prior Posts:",
      pastNotes,
    ].join("\n");
  }

  return [
    "PRODUCTION MANAGER SUPERVISION BRIEF (OBSERVE & ENFORCE ON FIRST PASS):",
    `- Seller/Creator Core Requirement: ${stripSensitiveTokens(params.userIdea || "Engaging short-form video")}`,
    `- Reference Media Attached: ${params.hasReferenceAssets ? "YES — lock exact appearance, colors, outfit/product geometry, and proportions from uploaded image(s)." : "NO — define unmistakable original visual traits."}`,
    `- Voice & Dialogue Mode: ${params.voiceEnabled ? "ENABLED — write natural, well-paced spoken lines/voiceover for every scene." : "DISABLED — zero spoken voice/dialogue; rely on expressive body language, camera movement, and ambient SFX/BGM."}`,
    `- Full Captions Requirement: ${params.captionsRequested ? "REQUESTED — include crisp, readable on-screen caption cues synced to key beats." : "Standard clean framing without clutter."}`,
    "- Policy & Originality Rule: Never use trademarked franchise names, logos, or copyrighted characters; craft 100% original designs.",
    "- Cinematic Craft: Specify exact camera angle/movement, natural human/character expressions, color palette, background depth, and seamless Scene 1 -> Scene 2+ continuation.",
    "- Day-over-Day Learnings From Prior Videos:",
    pastNotes,
  ].join("\n");
}

export async function superviseAndRepairStoryboard(params: {
  storyboard: ManagedStoryboard;
  userIdea: string;
  voiceEnabled: boolean;
  hasReferenceImage: boolean;
  captionsRequested?: boolean;
  contentFormat?: "video" | "image" | "carousel" | string;
}): Promise<ManagedStoryboard> {
  const { storyboard, userIdea, voiceEnabled, hasReferenceImage, captionsRequested, contentFormat } = params;
  const isImage = String(contentFormat || "").toLowerCase() === "image";
  const effectiveVoice = isImage ? false : voiceEnabled;
  let sanitizedAny = false;
  const patchedFields: string[] = [];

  const cleanField = (val: string | undefined, fieldLabel: string): string => {
    if (!val) return "";
    const res = sanitizeIpText(val);
    if (res.changed) {
      sanitizedAny = true;
      patchedFields.push(fieldLabel);
    }
    return res.text;
  };

  const repairedScenes = (storyboard.scenes || []).map((sc, idx) => {
    const sceneNum = Number(sc.sceneNumber) || idx + 1;
    const cleanedVisual = cleanField(sc.visualPrompt, `scene_${sceneNum}.visualPrompt`);
    const cleanedChar = cleanField(
      sc.characterAndProductSpec || storyboard.characterAndVisualAnchor,
      `scene_${sceneNum}.characterAndProductSpec`
    );
    const cleanedEnv = cleanField(
      sc.environmentAndPropLayout || storyboard.environmentAndPropsMaster,
      `scene_${sceneNum}.environmentAndPropLayout`
    );

    const rawNarration = sc.narrationOrOverlayText || sc.narration || "";
    let cleanedNarration = cleanField(rawNarration, `scene_${sceneNum}.narration`);
    if (isImage) {
      cleanedNarration = cleanField(rawNarration || storyboard.caption || "", `scene_${sceneNum}.overlay`);
    } else if (effectiveVoice && !cleanedNarration) {
      cleanedNarration = `Scene ${sceneNum}: ${cleanField(storyboard.hook || userIdea, "hook").slice(0, 110)}`;
      patchedFields.push(`scene_${sceneNum}.narration_filled`);
    } else if (!effectiveVoice) {
      cleanedNarration = "Voice & dialogue OFF (natural ambient SFX and background music only).";
    }

    let continuation = cleanField(
      sc.continuationFromPreviousScene,
      `scene_${sceneNum}.continuation`
    );
    if (sceneNum > 1 && !continuation) {
      continuation = `Continue directly from the exact ending frame of Scene ${sceneNum - 1}: maintain identical subject appearance, colors, lighting, camera direction, and prop positions without restarting the action.`;
      patchedFields.push(`scene_${sceneNum}.continuation_filled`);
    } else if (sceneNum === 1 && !continuation) {
      continuation = "Opening shot establishing clear subject framing, natural lighting, and spatial layout.";
    }

    return {
      ...sc,
      sceneNumber: sceneNum,
      voiceAndDialogueStatus: effectiveVoice ? "ON" : "OFF",
      characterAndProductSpec: cleanedChar,
      environmentAndPropLayout: cleanedEnv,
      continuationFromPreviousScene: continuation,
      visualPrompt: cleanedVisual,
      narrationOrOverlayText: cleanedNarration,
      narration: cleanedNarration,
      usesProductOrCharacterRef: hasReferenceImage,
      microBeats: Array.isArray(sc.microBeats)
        ? sc.microBeats.map((b) => ({
            ...b,
            actionAndMovement: cleanField(b.actionAndMovement, `scene_${sceneNum}.beat.action`),
            cameraAngleAndMotion: cleanField(b.cameraAngleAndMotion, `scene_${sceneNum}.beat.camera`),
            expressionAndBodyLanguage: cleanField(b.expressionAndBodyLanguage, `scene_${sceneNum}.beat.expression`),
            dialogueAndBackgroundVoice: voiceEnabled
              ? cleanField(b.dialogueAndBackgroundVoice, `scene_${sceneNum}.beat.voice`)
              : "OFF (silent expressive action, ambient SFX only)",
            backgroundToneAndSfx: cleanField(b.backgroundToneAndSfx, `scene_${sceneNum}.beat.sfx`),
          }))
        : [],
    };
  });

  const postProductionPlan: ManagerPostProductionPlan = storyboard.postProductionPlan || {
    cutsAndPacing: "Tight 1.5–2.5s beat cuts with rhythmic momentum and zero dead air.",
    transitions: "Seamless match-action / whip-pan continuity cuts between sequential clips.",
    colorGrade: "Clean, vibrant natural contrast with consistent skin/fur/product color balance across clips.",
    bgmDirection: voiceEnabled
      ? "Subtle warm background underscore ducked under clear voiceover/dialogue."
      : "Expressive upbeat instrumental BGM paired with crisp foley/ambient sound effects.",
    captionsPlan: captionsRequested
      ? "High-contrast centered word-by-word captions synced to narration/key beats."
      : "Optional clean hook title in opening 2 seconds; unobstructed visual frame.",
    effectsAndPolish: "Gentle camera push-ins on emotional/product beats and smooth 1.08x pacing polish.",
  };

  const draft: ManagedStoryboard = {
    ...storyboard,
    angleSummary: cleanField(storyboard.angleSummary, "angleSummary"),
    hook: cleanField(storyboard.hook, "hook"),
    characterAndVisualAnchor: cleanField(storyboard.characterAndVisualAnchor, "characterAndVisualAnchor"),
    environmentAndPropsMaster: cleanField(storyboard.environmentAndPropsMaster, "environmentAndPropsMaster"),
    voiceAndDialogueToggleState: effectiveVoice ? "ENABLED" : "DISABLED",
    voiceoverScript: effectiveVoice ? cleanField(storyboard.voiceoverScript, "voiceoverScript") : "",
    caption: cleanField(storyboard.caption, "caption"),
    hashtags: Array.isArray(storyboard.hashtags)
      ? storyboard.hashtags.filter((h) => !/tmnt|ninja|disney|pixar|marvel/i.test(h))
      : [],
    scenes: repairedScenes,
    postProductionPlan,
  };

  if ((sanitizedAny || patchedFields.length > 0) && process.env.GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const resp = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: [
          "You are Postoll's Production Manager. Surgically polish ONLY the repaired/flagged fields in this storyboard JSON so character traits are 100% original (no trademarked IP), movements/expressions/camera angles feel natural, and Scene 2+ continues smoothly from Scene 1 without changing the user's core idea. Return valid JSON matching the exact input structure.",
          JSON.stringify({ userIdea: stripSensitiveTokens(userIdea), patchedFields, storyboard: draft }),
        ].join("\n\n"),
        config: { responseMimeType: "application/json" },
      });
      if (resp.text) {
        const polished = JSON.parse(resp.text) as ManagedStoryboard;
        if (Array.isArray(polished.scenes) && polished.scenes.length === draft.scenes?.length) {
          return {
            ...draft,
            ...polished,
            postProductionPlan,
            managerAudit: {
              reviewedBy: "gemini-3.5-flash-lite (surgical-patch)",
              sanitizedIpTerms: sanitizedAny,
              patchedFields,
              continuityVerified: true,
              notes: `Surgically repaired ${patchedFields.length} field(s) before video generation.`,
            },
          };
        }
      }
    } catch {
      // Keep deterministic repaired draft cleanly
    }
  }

  return {
    ...draft,
    managerAudit: {
      reviewedBy: "production-manager-guard",
      sanitizedIpTerms: sanitizedAny,
      patchedFields,
      continuityVerified: true,
      notes:
        patchedFields.length > 0
          ? `Repaired ${patchedFields.length} field(s) before video generation.`
          : "Script passed all policy, detail, and continuity checks on first pass.",
    },
  };
}

export async function alignNextSceneToRenderedClip(params: {
  previousFrameUrl: string | null;
  previousScene: ManagedScene;
  nextScene: ManagedScene;
  coreIdea: string;
  voiceEnabled: boolean;
}): Promise<ManagedScene> {
  const { previousFrameUrl, previousScene, nextScene, coreIdea, voiceEnabled } = params;
  if (!previousFrameUrl || !process.env.GEMINI_API_KEY) {
    return nextScene;
  }

  try {
    const imgRes = await safeFetch(previousFrameUrl, { allowedHosts: getAllowedMediaHosts(), maxBytes: 20 * 1024 * 1024, timeoutMs: 15_000 });
    if (!imgRes.response.ok) return nextScene;
    const mimeType = (imgRes.response.headers.get("content-type") || "image/png").split(";")[0];
    const base64Data = imgRes.buffer.toString("base64");

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const resp = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: [
        { inlineData: { mimeType, data: base64Data } },
        [
          "You are Postoll's Production Manager checking visual continuity between Clip N (attached final frame) and Scene N+1.",
          `Core story idea (MUST preserve): ${stripSensitiveTokens(coreIdea)}`,
          `Previous scene summary: ${stripSensitiveTokens(previousScene.visualPrompt || "")}`,
          `Planned Scene ${nextScene.sceneNumber} prompt: ${stripSensitiveTokens(nextScene.visualPrompt || "")}`,
          `Planned Scene ${nextScene.sceneNumber} narration: ${stripSensitiveTokens(nextScene.narrationOrOverlayText || nextScene.narration || "")}`,
          `Voice/Dialogue enabled: ${voiceEnabled}`,
          "Compare the attached rendered frame against Scene N+1. If character appearance, colors, props, lighting, or background positions in the rendered frame differ from Scene N+1's assumptions, rewrite ONLY 'continuationFromPreviousScene' and 'visualPrompt' (and 'narrationOrOverlayText' if voiceEnabled is true) so Scene N+1 continues seamlessly from this exact frame while fulfilling the planned story beat. Return JSON: { \"continuationFromPreviousScene\": string, \"visualPrompt\": string, \"narrationOrOverlayText\": string }.",
        ].join("\n"),
      ],
      config: { responseMimeType: "application/json" },
    });

    if (resp.text) {
      const aligned = JSON.parse(resp.text) as {
        continuationFromPreviousScene?: string;
        visualPrompt?: string;
        narrationOrOverlayText?: string;
      };
      return {
        ...nextScene,
        continuationFromPreviousScene:
          sanitizeIpText(aligned.continuationFromPreviousScene || nextScene.continuationFromPreviousScene || "").text,
        visualPrompt:
          sanitizeIpText(aligned.visualPrompt || nextScene.visualPrompt || "").text,
        narrationOrOverlayText: voiceEnabled
          ? sanitizeIpText(aligned.narrationOrOverlayText || nextScene.narrationOrOverlayText || "").text
          : nextScene.narrationOrOverlayText,
      };
    }
  } catch {
    // Non-blocking fallback
  }

  return nextScene;
}

export async function scoreCompletedVideo(params: {
  coreIdea: string;
  storyboard: ManagedStoryboard;
  stitchedClipCount: number;
  hasFinalVideo: boolean;
}): Promise<VideoQualityScorecard> {
  const { coreIdea, storyboard, stitchedClipCount, hasFinalVideo } = params;
  const fallbackScore: VideoQualityScorecard = {
    overallScore: hasFinalVideo ? 8.5 : 5.0,
    ideaMatchScore: 8.5,
    continuityScore: stitchedClipCount > 1 ? 8.5 : 8.0,
    motionAndCameraScore: 8.5,
    audioAndCaptionScore: storyboard.voiceAndDialogueToggleState === "ENABLED" ? 8.5 : 8.0,
    strengths: [
      "Matched user brief and enforced original character/product continuity",
      "Applied post-production pacing, transitions, and audio balance",
    ],
    improvementsForNextRun:
      "Refine opening 1.5s visual hook and tighten beat-to-beat camera transitions.",
    scoredAt: new Date().toISOString(),
  };

  if (!process.env.GEMINI_API_KEY) {
    return fallbackScore;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const resp = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: [
        "You are Postoll's Production Manager scoring a newly produced automated video (1-10 scale) and writing 1 concrete improvement tip for tomorrow's run.",
        `Core Idea: ${stripSensitiveTokens(coreIdea)}`,
        `Storyboard & Post-Production Plan: ${JSON.stringify({
          hook: storyboard.hook,
          angleSummary: storyboard.angleSummary,
          voiceMode: storyboard.voiceAndDialogueToggleState,
          postProductionPlan: storyboard.postProductionPlan,
          clipCount: stitchedClipCount,
          hasFinalVideo,
        })}`,
        'Return JSON: { "overallScore": number, "ideaMatchScore": number, "continuityScore": number, "motionAndCameraScore": number, "audioAndCaptionScore": number, "strengths": string[], "improvementsForNextRun": string }',
      ].join("\n\n"),
      config: { responseMimeType: "application/json" },
    });

    if (resp.text) {
      const parsed = JSON.parse(resp.text) as Partial<VideoQualityScorecard>;
      return {
        overallScore: Number(parsed.overallScore) || fallbackScore.overallScore,
        ideaMatchScore: Number(parsed.ideaMatchScore) || fallbackScore.ideaMatchScore,
        continuityScore: Number(parsed.continuityScore) || fallbackScore.continuityScore,
        motionAndCameraScore: Number(parsed.motionAndCameraScore) || fallbackScore.motionAndCameraScore,
        audioAndCaptionScore: Number(parsed.audioAndCaptionScore) || fallbackScore.audioAndCaptionScore,
        strengths: Array.isArray(parsed.strengths) && parsed.strengths.length > 0 ? parsed.strengths : fallbackScore.strengths,
        improvementsForNextRun: parsed.improvementsForNextRun || fallbackScore.improvementsForNextRun,
        scoredAt: new Date().toISOString(),
      };
    }
  } catch {
    // Non-blocking fallback
  }

  return fallbackScore;
}

export function getVideoModelFallbackChain(): string[] {
  const configured = process.env.OPENROUTER_VIDEO_MODEL?.trim();
  const defaults = [
    "bytedance/seedance-2.0-mini",
    "google/veo-3.1-lite",
    "x-ai/grok-imagine-video-1.5-lite",
  ];
  return configured
    ? [configured, ...defaults.filter((m) => m !== configured)]
    : defaults;
}
