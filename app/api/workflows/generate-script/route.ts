// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import {
  checkAndDeductCredits,
  CREDIT_COSTS,
  logApiCost,
  refundCredits,
} from "@/lib/billing/credits";

const generateScriptBodySchema = z
  .object({
    name: z.string().trim().max(200).optional(),
    source: z.enum(["ai_generated", "user_uploaded", ""]).optional(),
    contentDescription: z.string().trim().min(1).max(3000),
    formats: z.array(z.string().trim().max(50)).max(10).optional(),
    styles: z.array(z.string().trim().max(80)).max(15).optional(),
    enablePost: z.boolean().optional(),
    enableReel: z.boolean().optional(),
    showLogo: z.boolean().optional(),
    showPageName: z.boolean().optional(),
    brandName: z.string().trim().max(200).optional(),
    textOverlay: z.boolean().optional(),
    videoMode: z.string().trim().max(80).optional(),
    voiceOver: z.boolean().optional(),
    voiceType: z.string().trim().max(80).optional(),
    voiceStyle: z.string().trim().max(80).optional(),
    characterEnabled: z.boolean().optional(),
    characterType: z.string().trim().max(80).optional(),
    characterGender: z.string().trim().max(40).optional(),
    characterAge: z.string().trim().max(40).optional(),
    targetCountries: z.array(z.string().trim().max(80)).max(50).optional(),
    backgroundMusic: z.boolean().optional(),
    language: z.string().trim().max(60).optional(),
    videoLanguage: z.string().trim().max(60).optional(),
    uploadDescription: z.string().trim().max(2000).optional(),
    generateCaption: z.boolean().optional(),
    generateHashtags: z.boolean().optional(),
    generateDescription: z.boolean().optional(),
    addSubtitles: z.boolean().optional(),
    autoEdit: z.boolean().optional(),
  })
  .strict();

type GeneratedScripts = {
  reelScript: string;
  postScript: string;
};

function cleanString(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseJsonResponse(text: string): GeneratedScripts {
  try {
    const parsed = JSON.parse(text);
    return {
      reelScript:
        typeof parsed?.reelScript === "string" ? parsed.reelScript.trim() : "",
      postScript:
        typeof parsed?.postScript === "string" ? parsed.postScript.trim() : "",
    };
  } catch {
    // Continue to code-fence cleanup
  }

  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    return {
      reelScript:
        typeof parsed?.reelScript === "string" ? parsed.reelScript.trim() : "",
      postScript:
        typeof parsed?.postScript === "string" ? parsed.postScript.trim() : "",
    };
  } catch {
    return {
      reelScript: cleaned,
      postScript: cleaned,
    };
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedUser(request, {
    routeName: "workflows-generate-script",
    maxRequests: 25,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const creditCost = CREDIT_COSTS.caption;
  const deducted = await checkAndDeductCredits({
    userId: auth.user.id,
    cost: creditCost,
    endpoint: "/api/workflows/generate-script",
    provider: "openai",
    estimatedCostUsd: 0.002,
  });
  if (!deducted.ok) return deducted.response;

  try {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/workflows/generate-script",
        provider: "openai",
        reason: "OPENAI_API_KEY is not configured",
      });
      return NextResponse.json(
        { error: "OPENAI_API_KEY is not configured." },
        { status: 500 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = generateScriptBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/workflows/generate-script",
        provider: "openai",
        reason: "Invalid request payload",
      });
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const contentDescription = cleanString(body.contentDescription);
    const formats = cleanStringArray(body.formats);
    const styles = cleanStringArray(body.styles);
    const targetCountries = cleanStringArray(body.targetCountries);
    const language = cleanString(body.language) || "English";
    const videoLanguage = cleanString(body.videoLanguage) || language;
    const brandName = cleanString(body.brandName);
    const source = cleanString(body.source);

    const wantsReel =
      body.enableReel === true ||
      formats.some((format) => format.toLowerCase() === "reel");

    const wantsPost =
      body.enablePost === true ||
      formats.some((format) => format.toLowerCase() === "post");

    if (!wantsReel && !wantsPost) {
      await refundCredits({
        userId: auth.user.id,
        amount: creditCost,
        endpoint: "/api/workflows/generate-script",
        provider: "openai",
        reason: "No content type selected",
      });
      return NextResponse.json(
        { error: "Please select at least one content type: Post or Reel." },
        { status: 400 }
      );
    }

    const context = [
      `Content request:\n${contentDescription}`,
      `Source:\n${source || "ai_generated"}`,
      `Content types:\n${
        formats.length > 0
          ? formats.join(", ")
          : [wantsPost ? "Post" : "", wantsReel ? "Reel" : ""]
              .filter(Boolean)
              .join(", ")
      }`,
      `Visual styles:\n${styles.length > 0 ? styles.join(", ") : "Not specified"}`,
      `Brand/page name:\n${brandName || "Not specified"}`,
      `Logo enabled:\n${body.showLogo === true ? "Yes" : "No"}`,
      `Brand/page name enabled:\n${body.showPageName === true ? "Yes" : "No"}`,
      `Text overlay:\n${body.textOverlay === true ? "Yes" : "No"}`,
      `Video mode:\n${cleanString(body.videoMode) || "Not specified"}`,
      `Voice over:\n${body.voiceOver === true ? "Yes" : "No"}`,
      `Voice type:\n${cleanString(body.voiceType) || "Not specified"}`,
      `Voice style:\n${cleanString(body.voiceStyle) || "Not specified"}`,
      `AI character:\n${body.characterEnabled === true ? "Yes" : "No"}`,
      `Character type:\n${cleanString(body.characterType) || "Not specified"}`,
      `Character gender:\n${cleanString(body.characterGender) || "Not specified"}`,
      `Character age:\n${cleanString(body.characterAge) || "Not specified"}`,
      `Target countries:\n${targetCountries.length > 0 ? targetCountries.join(", ") : "Not specified"}`,
      `Background music:\n${body.backgroundMusic === true ? "Yes" : "No"}`,
      `Content language:\n${language}`,
      `Video language:\n${videoLanguage}`,
      `Uploaded-content description:\n${cleanString(body.uploadDescription) || "Not applicable"}`,
      `Generate caption:\n${body.generateCaption !== false ? "Yes" : "No"}`,
      `Generate hashtags:\n${body.generateHashtags !== false ? "Yes" : "No"}`,
      `Generate description:\n${body.generateDescription !== false ? "Yes" : "No"}`,
      `Add subtitles:\n${body.addSubtitles === true ? "Yes" : "No"}`,
      `Auto edit video:\n${body.autoEdit === true ? "Yes" : "No"}`,
    ].join("\n\n");

    const prompt = `You are Postoll's content strategy and script generation engine.
Create TWO independent content strategies:
1. Reel Script
2. Post Script

RULES:
- If a content type was NOT selected, return an empty string for that script.
- Do NOT create a Reel Script when Reel was not selected, or a Post Script when Post was not selected.
- Use reasonable defaults when optional fields are missing; prioritize the user's content description.
- Reel: ~30-second short-form video structured into ~3 scenes (8-12s each) with scene number, title, visual direction, dialogue/narration, and duration.
- Post: distinct visual/text social post strategy with hook, main message, visual direction, on-image text if appropriate, caption direction, CTA, and hashtag direction.
- If logo is enabled, note logo placement without inventing a URL.
- Write in ${videoLanguage}.

WORKFLOW DATA:
${context}

Return ONLY valid JSON:
{
  "reelScript": "string",
  "postScript": "string"
}`;

    const model = process.env.POSTOLL_SCRIPT_MODEL?.trim() || "gpt-4o-mini";
    const openai = new OpenAI({ apiKey });

    const response = await openai.responses.create({
      model,
      input: prompt,
      temperature: 0.8,
    });

    const outputText = response.output_text?.trim();
    if (!outputText) {
      throw new Error("Postoll did not receive a script from the AI model.");
    }

    const generated = parseJsonResponse(outputText);
    const result: GeneratedScripts = {
      reelScript: wantsReel ? generated.reelScript : "",
      postScript: wantsPost ? generated.postScript : "",
    };

    if (wantsReel && !result.reelScript) {
      throw new Error("Postoll was unable to generate the Reel Script.");
    }
    if (wantsPost && !result.postScript) {
      throw new Error("Postoll was unable to generate the Post Script.");
    }

    await logApiCost({
      userId: auth.user.id,
      provider: `openai:${model}`,
      endpoint: "/api/workflows/generate-script",
      estimatedCostUsd: 0.002,
      creditsCharged: 0,
      metadata: { wantsReel, wantsPost },
    });

    return NextResponse.json({
      success: true,
      reelScript: result.reelScript,
      postScript: result.postScript,
    });
  } catch (error: unknown) {
    await refundCredits({
      userId: auth.user.id,
      amount: creditCost,
      endpoint: "/api/workflows/generate-script",
      provider: "openai",
      reason: error instanceof Error ? error.message : "Script generation failed",
    });

    const message =
      error instanceof Error ? error.message : "Unable to generate workflow scripts.";

    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
