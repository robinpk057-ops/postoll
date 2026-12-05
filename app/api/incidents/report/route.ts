// Auth type: (e) same-origin client telemetry with IP rate limit & fingerprint dedupe
// PUBLIC_ROUTE
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSameOrigin, createServiceRoleClient } from "@/lib/security/guards";
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";
import { jsonErrorResponse } from "@/lib/security/errorResponse";

const incidentReportSchema = z
  .object({
    message: z.string().trim().min(1).max(400).optional(),
    route: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

const DEDUPE_WINDOW_MS = 15 * 60 * 1000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 15;

const ipBuckets = new Map<string, { count: number; resetAt: number }>();

function checkIpRateLimit(ip: string): boolean {
  const now = Date.now();
  const existing = ipBuckets.get(ip);
  if (!existing || existing.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= RATE_MAX_PER_WINDOW) {
    return false;
  }
  existing.count += 1;
  return true;
}

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

async function isDuplicateFingerprint(fingerprint: string): Promise<boolean> {
  const adminDb = createServiceRoleClient();
  if (!adminDb) return false;

  const sinceIso = new Date(Date.now() - DEDUPE_WINDOW_MS).toISOString();
  const { data, error } = await adminDb
    .from("watchdog_incidents")
    .select("id, occurrence_count, last_seen_at")
    .eq("fingerprint", fingerprint)
    .gte("last_seen_at", sinceIso)
    .order("last_seen_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return false;

  const currentCount = typeof data.occurrence_count === "number" ? data.occurrence_count : 1;
  await adminDb
    .from("watchdog_incidents")
    .update({
      occurrence_count: currentCount + 1,
      last_seen_at: new Date().toISOString(),
    })
    .eq("id", data.id);

  return true;
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip)) {
    return NextResponse.json({ error: "Too many incident reports" }, { status: 429 });
  }

  const rawBody: unknown = await req.json().catch(() => ({}));
  const parsed = incidentReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid incident payload" },
      { status: 400 }
    );
  }

  const message = parsed.data.message || "Unhandled client runtime error";
  const route = parsed.data.route || "unknown-route";
  const fingerprint = `frontend-error:${route}:${message.slice(0, 80)}`;

  const duplicate = await isDuplicateFingerprint(fingerprint);
  if (duplicate) {
    return NextResponse.json({ ok: true, deduplicated: true });
  }

  await reportProjectIncident({
    fingerprint,
    source: "watchdog_probe",
    severity: "critical",
    category: "frontend_route",
    title: `Frontend Runtime Error on ${route}`,
    summary: message,
    recommendedAction: "Inspect browser stack trace and recent deployment logs for this route.",
    affectedRouteOrFeature: route,
  });

  return NextResponse.json({ ok: true });
}