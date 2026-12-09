// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";
import { createVideoJob } from "@/lib/video-studio/create-job";
import { createJobDeps, loadBrandKit } from "@/lib/video-studio/runtime-create";

export const maxDuration = 60;

const factSchema = z.object({
  kind: z.enum(["name", "address", "phone", "price", "offer", "dish", "other"]),
  value: z.string().trim().min(1).max(300),
});

const bodySchema = z
  .object({
    idea: z.string().trim().min(1).max(2000),
    style: z.string().trim().min(1).max(60),
    tier: z.enum(["default", "premium"]).default("default"),
    totalSeconds: z.number().int().min(5).max(45),
    voiceMode: z.enum(["none", "narrator", "characters"]).default("none"),
    facts: z.array(factSchema).max(30).default([]),
    referenceUrls: z.array(z.string().url().max(1000)).max(12).default([]),
    scheduledFor: z.string().datetime(),
    idempotencyKey: z.string().trim().min(8).max(120),
    realPersonConsent: z.boolean().optional(),
    brandKitId: z.string().uuid().optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  // The video studio stays off until it is switched on deliberately.
  if (process.env.VIDEO_STUDIO_ENABLED !== "true") {
    return NextResponse.json({ error: "Video studio is not available yet." }, { status: 404 });
  }
  const auth = await requireAuthenticatedUser(req, { routeName: "video-studio-jobs", maxRequests: 10, windowMs: 60_000 });
  if (!auth.ok) return auth.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const b = parsed.data;

  // Reference images must live in our own storage, never an arbitrary link.
  const storageHost = (() => {
    try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "").host; } catch { return ""; }
  })();
  const allowed = b.referenceUrls.every((u) => {
    try { const x = new URL(u); return x.protocol === "https:" && !!storageHost && x.host === storageHost; } catch { return false; }
  });
  if (!allowed) return NextResponse.json({ error: "Reference images must be uploaded to Postoll first." }, { status: 400 });

  const when = new Date(b.scheduledFor);
  if (when.getTime() < Date.now() + 60_000) {
    return NextResponse.json({ error: "Choose a post time in the future." }, { status: 400 });
  }

  let brand: Awaited<ReturnType<typeof loadBrandKit>> | undefined;
  if (b.brandKitId) {
    brand = await loadBrandKit(auth.user.id, b.brandKitId);
    if (!brand) return NextResponse.json({ error: "Brand kit not found." }, { status: 404 });
  }

  const result = await createVideoJob(createJobDeps(), {
    userId: auth.user.id,
    request: {
      idea: b.idea, style: b.style, tier: b.tier, totalSeconds: b.totalSeconds, voiceMode: b.voiceMode,
      facts: b.facts, referenceImages: b.referenceUrls.length, realPersonConsent: b.realPersonConsent,
    },
    referenceUrls: b.referenceUrls,
    scheduledFor: when,
    idempotencyKey: b.idempotencyKey,
    brand: brand ?? undefined,
  });

  if (result.ok) return NextResponse.json({ jobId: result.jobId, credits: result.credits, duplicate: result.duplicate });
  const status = result.reason === "insufficient_credits" ? 402 : result.reason === "plan" ? 422 : 500;
  return NextResponse.json({ error: result.messages[0] ?? "Could not create the video.", messages: result.messages }, { status });
}
