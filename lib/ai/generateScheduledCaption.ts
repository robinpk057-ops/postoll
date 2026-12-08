import { buildAutoCaptionPrompt, parseAutoCaptionResponse } from "@/lib/content/autoCaption";

/**
 * Asks Gemini for a fresh caption + 5 lowercase hashtags for one scheduled post.
 * Never throws: returns null on any problem (missing key, timeout, bad reply) so
 * the caller can fall back to the last caption and the post still goes out.
 */
export async function generateScheduledCaption(params: {
  idea: string;
  previousCaptions: string[];
  timeoutMs?: number;
}): Promise<{ caption: string; hashtags: string[] } | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  const idea = params.idea.trim();
  if (!apiKey || idea.length < 3) return null;

  const model = process.env.GEMINI_PLAN_MODEL || "gemini-3.8-flash";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 10_000);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: buildAutoCaptionPrompt(idea, params.previousCaptions) }] }],
          generationConfig: {
            temperature: 0.95,
            maxOutputTokens: 1024,
            responseMimeType: "application/json",
          },
        }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("[auto-caption] Gemini error", res.status, model, JSON.stringify(data?.error ?? data).slice(0, 300));
      return null;
    }
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: { text?: string }) => p.text || "").join("")
      : "";
    return parseAutoCaptionResponse(text);
  } catch (err) {
    console.error("[auto-caption] request failed:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
