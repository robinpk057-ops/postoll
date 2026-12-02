import { NextRequest, NextResponse } from "next/server";
import { isSameOrigin, verifyAdminRequest } from "@/lib/security/guards";
import {
  loadNotificationSettings,
  normalizeNotificationSettings,
  saveNotificationSettings,
} from "@/lib/watchdog/settings";
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";

export const dynamic = "force-dynamic";

export async function GET() {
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
  const auth = await verifyAdminRequest();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await req.json().catch(() => null);
  const normalized = normalizeNotificationSettings(body);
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

