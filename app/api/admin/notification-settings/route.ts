// Auth type: (a) user session (admin-only via verifyAdminRequest)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/lib/security";
import { isSameOrigin, verifyAdminRequest } from "@/lib/security/guards";
import {
  loadNotificationSettings,
  normalizeNotificationSettings,
  saveNotificationSettings,
} from "@/lib/watchdog/settings";
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";

export const dynamic = "force-dynamic";

const notificationSettingsSchema = z.record(z.string(), z.unknown());

export async function GET(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`admin-notif-get:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const auth = await verifyAdminRequest();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const settings = await loadNotificationSettings();
  return NextResponse.json({ settings });
}

export async function PUT(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`admin-notif-put:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const auth = await verifyAdminRequest();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rawBody: unknown = await req.json().catch(() => null);
  const parsed = notificationSettingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid notification settings payload" },
      { status: 400 }
    );
  }

  const normalized = normalizeNotificationSettings(parsed.data);
  const saved = await saveNotificationSettings(normalized);
  if (!saved.ok) {
    return NextResponse.json(
      { error: saved.error || "Failed to save notification settings" },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, settings: normalized });
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`admin-notif-test:${ip}`, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const auth = await verifyAdminRequest();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const result = await reportProjectIncident(
    {
      fingerprint: `test-alert-${Date.now()}`,
      source: "watchdog_probe",
      severity: "info",
      category: "security",
      title: "Postoll Notification Settings Test Alert",
      summary:
        "This is a manual test notification verifying that project-wide email and webhook alerts are working.",
      recommendedAction: "No action required — your notification channel is active.",
      affectedRouteOrFeature: "/admin (Notification Settings)",
    },
    { forceNotify: true }
  );

  return NextResponse.json(result);
}