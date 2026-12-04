// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

export const maxDuration = 30;

const captionBodySchema = z
  .object({
    description: z.string().trim().min(1).max(2000),
    contentType: z.enum(["post", "reel"]).optional().default("post"),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`ai-caption:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json().catch(() => null);
    const parsedBody = captionBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: "Valid description is required" },
        { status: 400 }
      );
    }

    const { description, contentType } = parsedBody.data;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "AI service is not configured" },
        { status: 500 }
      );
    }

    const model = process.env.GEMINI_PLAN_MODEL || "gemini-2.5-flash";

    const prompt = `You are a social media copywriter for Instagram.
Write a short caption (max 2 sentences) and 8-12 hashtags (no # symbol).

Content type: ${contentType}
User description:
"""
${description}
"""

Respond with ONLY valid JSON:
{"caption":"...","hashtags":["tag1","tag2"]}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const geminiRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 2048,
          responseMimeType: "application/json",
        },
      }),
    });

    const geminiData = await geminiRes.json().catch(() => ({}));

    if (!geminiRes.ok) {
      console.error("Gemini error:", geminiData);
      return NextResponse.json(
        { error: "AI caption generation failed" },
        { status: 502 }
      );
    }

    const parts = geminiData?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: { text?: string }) => p.text || "").join("")
      : "";

    if (!text.trim()) {
      console.error("Gemini empty response");
      return NextResponse.json(
        { error: "AI returned an empty response" },
        { status: 502 }
      );
    }

    let parsed: { caption?: string; hashtags?: string[] } = {};
    try {
      const cleaned = text
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      parsed = JSON.parse(cleaned);
    } catch {
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          parsed = JSON.parse(match[0]);
        } catch {
          return NextResponse.json(
            { error: "Could not parse AI response" },
            { status: 502 }
          );
        }
      } else {
        return NextResponse.json(
          { error: "Could not parse AI response" },
          { status: 502 }
        );
      }
    }

    const caption = String(parsed.caption || "").trim();
    const hashtags = Array.isArray(parsed.hashtags)
      ? parsed.hashtags
          .map((t) => String(t).replace(/^#/, "").trim())
          .filter(Boolean)
          .slice(0, 15)
      : [];

    if (!caption) {
      return NextResponse.json(
        { error: "AI returned an empty caption" },
        { status: 502 }
      );
    }

    return NextResponse.json({ caption, hashtags });
  } catch (err) {
    console.error("ai/caption error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}