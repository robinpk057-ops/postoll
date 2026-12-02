import { NextRequest, NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/security/guards";
import { reportProjectIncident } from "@/lib/watchdog/reportIncident";

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const message =
    typeof body.message === "string" && body.message.trim()
      ? body.message.trim().slice(0, 400)
      : "Unhandled client runtime error";
  const route =
    typeof body.route === "string" && body.route.trim()
      ? body.route.trim().slice(0, 160)
      : "unknown-route";

  await reportProjectIncident({
    fingerprint: `frontend-error:${route}:${message.slice(0, 80)}`,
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
