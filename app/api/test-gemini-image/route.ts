// Auth type: (a) user session (admin-only via verifyAdminRequest)
import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { verifyAdminRequest } from "@/lib/security/guards";
import { checkRateLimit, getClientIp } from "@/lib/security";
import { logApiCost } from "@/lib/billing/credits";

const testGeminiImageBodySchema = z
  .object({
    prompt: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export async function POST(req: Request) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`test-gemini-image:${ip}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const adminCheck = await verifyAdminRequest();
  if (!adminCheck.ok) {
    return NextResponse.json(
      { error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const rawBody: unknown = await req.json().catch(() => ({}));
    const parsed = testGeminiImageBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing from environment configuration" },
        { status: 500 }
      );
    }

    const model = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
    const prompt =
      parsed.data.prompt || "A cinematic street band performing in Paris at sunset";

    const ai = new GoogleGenAI({ apiKey });

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseModalities: ["TEXT", "IMAGE"],
      },
    });

    await logApiCost({
      userId: adminCheck.actor.userId,
      provider: `google:${model}`,
      endpoint: "/api/test-gemini-image",
      estimatedCostUsd: 0.04,
      creditsCharged: 0,
      status: "admin_test",
      metadata: { promptLength: prompt.length },
    });

    const parts = response.candidates?.[0]?.content?.parts || [];

    for (const part of parts) {
      if (part.inlineData?.data) {
        return NextResponse.json({
          success: true,
          mimeType: part.inlineData.mimeType,
          imageBase64: part.inlineData.data,
        });
      }
    }

    return NextResponse.json(
      {
        success: false,
        error: "Gemini returned no image",
      },
      { status: 500 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Gemini image test failed",
      },
      { status: 500 }
    );
  }
}
