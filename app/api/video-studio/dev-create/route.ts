// Auth type: (b) cron secret via verifyCronSecret
// Internal test entry: creates a video job for a given user through the same
// checked path as the real route. Off unless VIDEO_STUDIO_ENABLED=true.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyCronSecret } from "@/lib/security/cron";
import { createVideoJob } from "@/lib/video-studio/create-job";
import { createJobDeps, loadBrandKit } from "@/lib/video-studio/runtime-create";

export const maxDuration = 60;

const schema = z.object({
  userId: z.string().uuid(),
  idea: z.string().min(1).max(2000),
  style: z.string().min(1).max(60),
  tier: z.enum(["default", "premium"]).default("default"),
  totalSeconds: z.number().int().min(5).max(45),
  voiceMode: z.enum(["none", "narrator", "characters"]).default("none"),
  facts: z.array(z.object({ kind: z.enum(["name", "address", "phone", "price", "offer", "dish", "other"]), value: z.string().min(1).max(300) })).default([]),
  scheduledFor: z.string().datetime(),
  idempotencyKey: z.string().min(8).max(120),
  brandKitId: z.string().uuid().optional(),
  referenceNotes: z.string().max(3500).optional(),
  recent: z.object({ trend: z.array(z.string()).optional(), look: z.array(z.string()).optional(), type: z.array(z.string()).optional(), rhythm: z.array(z.string()).optional(), music: z.array(z.string()).optional() }).optional(),
}).strict();

export async function POST(req: NextRequest) {
  if (process.env.VIDEO_STUDIO_ENABLED !== "true") return NextResponse.json({ error: "disabled" }, { status: 404 });
  if (!verifyCronSecret(req)) return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "bad_request", issues: p.error.issues.map((i) => i.message) }, { status: 400 });
  const b = p.data;
  const brand = b.brandKitId ? await loadBrandKit(b.userId, b.brandKitId) : undefined;
  if (b.brandKitId && !brand) return NextResponse.json({ error: "brand kit not found" }, { status: 404 });
  const r = await createVideoJob(createJobDeps(), {
    userId: b.userId,
    request: { idea: b.idea, style: b.style, tier: b.tier, totalSeconds: b.totalSeconds, voiceMode: b.voiceMode, facts: b.facts, referenceImages: 0 },
    referenceUrls: [],
    scheduledFor: new Date(b.scheduledFor),
    idempotencyKey: b.idempotencyKey,
    brand: brand ?? undefined,
    recent: b.recent,
    referenceNotes: b.referenceNotes,
  });
  return NextResponse.json(r, { status: r.ok ? 200 : 422 });
}
