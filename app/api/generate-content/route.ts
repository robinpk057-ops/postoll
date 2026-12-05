import { jsonErrorResponse } from "@/lib/security/errorResponse";
// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import {
  CREDIT_COSTS,
  estimateGeminiTextCostUsd,
  logApiCost,
  withCredits,
} from "@/lib/billing/credits";

type GeneratedPost = {
  title: string;
  caption: string;
  hashtags: string[];
  imagePrompt: string;
};

type GeneratedReelScene = {
  sceneNumber: number;
  durationSeconds: number;
  visual: string;
  voiceover: string;
  onScreenText: string;
};

type GeneratedReel = {
  title: string;
  caption: string;
  hashtags: string[];
  hook: string;
  totalDurationSeconds: number;
  scenes: GeneratedReelScene[];
};

type GeneratedContent =
  | {
      type: "post";
      post: GeneratedPost;
    }
  | {
      type: "reel";
      reel: GeneratedReel;
    };

const generateContentBodySchema = z
  .object({
    contentType: z.enum(["post", "reel"]),
    topic: z.string().trim().min(1).max(2000),
    brandName: z.string().trim().max(200).optional(),
    audience: z.string().trim().max(400).optional(),
    tone: z.string().trim().max(120).optional(),
    language: z.string().trim().max(80).optional(),
  })
  .strict();

const postSchema = {
  type: "object",
  properties: {
    type: {
      type: "string",
      enum: ["post"],
    },
    post: {
      type: "object",
      properties: {
        title: { type: "string" },
        caption: { type: "string" },
        hashtags: {
          type: "array",
          items: { type: "string" },
        },
        imagePrompt: { type: "string" },
      },
      required: ["title", "caption", "hashtags", "imagePrompt"],
    },
  },
  required: ["type", "post"],
};

const reelSchema = {
  type: "object",
  properties: {
    type: {
      type: "string",
      enum: ["reel"],
    },
    reel: {
      type: "object",
      properties: {
        title: { type: "string" },
        caption: { type: "string" },
        hashtags: {
          type: "array",
          items: { type: "string" },
        },
        hook: { type: "string" },
        totalDurationSeconds: { type: "integer" },
        scenes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sceneNumber: { type: "integer" },
              durationSeconds: { type: "integer" },
              visual: { type: "string" },
              voiceover: { type: "string" },
              onScreenText: { type: "string" },
            },
            required: [
              "sceneNumber",
              "durationSeconds",
              "visual",
              "voiceover",
              "onScreenText",
            ],
          },
        },
      },
      required: [
        "title",
        "caption",
        "hashtags",
        "hook",
        "totalDurationSeconds",
        "scenes",
      ],
    },
  },
  required: ["type", "reel"],
};

function cleanHashtags(hashtags: unknown): string[] {
  if (!Array.isArray(hashtags)) return [];
  return hashtags
    .map((item) => String(item).trim().replace(/^#+/, ""))
    .filter(Boolean)
    .slice(0, 15);
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedUser(request, {
    routeName: "generate-content",
    maxRequests: 25,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const user = auth.user;
  const creditCost = CREDIT_COSTS.caption;
  const creditRef = `generate-content:${user.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const execRes = await withCredits(
    user.id,
    creditCost,
    creditRef,
    async () => {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = generateContentBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        success: false as const,
        earlyStatus: 400 as const,
        error: "Invalid request payload.",
        details: parsed.error.flatten(),
      };
    }

    const { contentType, topic, brandName, audience, tone, language } = parsed.data;

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (!geminiKey) {
      throw new Error("GEMINI_API_KEY is missing from environment configuration.");
    }

    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const safeBrand = (brandName || "").trim();
    const safeAudience = (audience || "").trim();
    const safeTone = (tone || "").trim() || "Professional";
    const safeLanguage = (language || "").trim() || "English";

    const schema = contentType === "post" ? postSchema : reelSchema;
    const prompt =
      contentType === "post"
        ? `You are Postoll, an AI social media content strategist.
Create a high-quality social media POST.

USER REQUEST:
${topic}

BRAND:
${safeBrand || "Not provided"}

TARGET AUDIENCE:
${safeAudience || "General audience"}

TONE:
${safeTone}

LANGUAGE:
${safeLanguage}

Requirements:
1. Create a strong, concise title.
2. Write a natural social media caption.
3. Generate relevant hashtags.
4. Create a detailed image-generation prompt describing composition, subject, lighting, camera/style, environment, colors and mood.
5. Do not put hashtags inside the caption.
6. Return ONLY the requested JSON structure.`
        : `You are Postoll, an AI social media content strategist, short-form video scriptwriter and creative director.
Create a high-quality social media REEL.

USER REQUEST:
${topic}

BRAND:
${safeBrand || "Not provided"}

TARGET AUDIENCE:
${safeAudience || "General audience"}

TONE:
${safeTone}

LANGUAGE:
${safeLanguage}

Requirements:
1. Create a strong reel title.
2. Create a powerful opening hook.
3. Create a social media caption.
4. Generate relevant hashtags.
5. Create a short-form reel with approximately 3 to 4 scenes (~30 seconds total).
6. Every scene must contain sceneNumber, durationSeconds, visual, voiceover, and onScreenText.
7. Keep voiceover conversational and flow naturally from beginning to end.
8. Return ONLY the requested JSON structure.`;

    const model = "gemini-2.5-flash";
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: schema,
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error("Gemini returned an empty response.");
    }

    let generated: GeneratedContent;
    try {
      generated = JSON.parse(rawText) as GeneratedContent;
    } catch {
      throw new Error("The AI returned an invalid content plan.");
    }

    if (generated.type === "post" && generated.post) {
      generated.post.hashtags = cleanHashtags(generated.post.hashtags);
    }
    if (generated.type === "reel" && generated.reel) {
      generated.reel.hashtags = cleanHashtags(generated.reel.hashtags);
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    if (!serviceRoleKey || !supabaseUrl) {
      throw new Error("Supabase server environment variables are missing.");
    }

    const { createClient } = await import("@supabase/supabase-js");
    const adminSupabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const publicPlan =
      generated.type === "post"
        ? {
            type: "post" as const,
            title: generated.post.title,
            caption: generated.post.caption,
            hashtags: generated.post.hashtags,
            imagePrompt: generated.post.imagePrompt,
          }
        : {
            type: "reel" as const,
            title: generated.reel.title,
            caption: generated.reel.caption,
            hashtags: generated.reel.hashtags,
            hook: generated.reel.hook,
            totalDurationSeconds: generated.reel.totalDurationSeconds,
          };

    const internalPlan =
      generated.type === "reel"
        ? {
            ...publicPlan,
            internal: {
              scenes: generated.reel.scenes,
            },
          }
        : {
            ...publicPlan,
            internal: {},
          };

    const { data: savedContent, error: saveError } = await adminSupabase
      .from("content")
      .insert({
        user_id: user.id,
        plan: internalPlan,
      })
      .select("id")
      .single();

    if (saveError || !savedContent) {
      throw new Error(
        `AI generated successfully, but saving failed: ${saveError?.message || "Unknown error"}`
      );
    }

    const usage = (
      response as unknown as {
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      }
    ).usageMetadata;
    const estCost = estimateGeminiTextCostUsd({
      model,
      inputTokens: usage?.promptTokenCount,
      outputTokens: usage?.candidatesTokenCount,
    });

    await logApiCost({
      userId: user.id,
      provider: `google:${model}`,
      endpoint: "/api/generate-content",
      estimatedCostUsd: estCost || 0.003,
      creditsCharged: 0,
      metadata: { contentType, contentId: savedContent.id },
    });
      return {
        success: true as const,
        contentId: savedContent.id,
        contentType,
        content: publicPlan,
      };
    } catch (error) {
      return {
        success: false as const,
        error: error instanceof Error ? error.message : "Content generation failed",
        earlyStatus: 500 as const, internalError: error,
      };
    }
    },
    { endpoint: "/api/generate-content", provider: "gemini" }
  );

  if (!execRes.ok) {
    return execRes.response;
  }

  if (!execRes.data.success) {
    if (execRes.data.earlyStatus === 400) {
      return NextResponse.json(
        { error: execRes.data.error, details: execRes.data.details },
        { status: 400 }
      );
    }
    return jsonErrorResponse(
      "Something went wrong while generating content.",
      500,
      execRes.data.internalError
    );
  }

  return NextResponse.json({
    success: true,
    contentId: execRes.data.contentId,
    contentType: execRes.data.contentType,
    content: execRes.data.content,
  });
}