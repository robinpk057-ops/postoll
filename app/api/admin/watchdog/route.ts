// Auth type: (a) user session (admin-only via verifyAdminRequest)
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";
import {
  createServiceRoleClient,
  isSameOrigin,
  recordAdminAudit,
  verifyAdminRequest,
} from "@/lib/security/guards";

export const dynamic = "force-dynamic";

const watchdogPatchSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    status: z.enum(["open", "acknowledged", "resolved"]),
  })
  .strict();

export async function GET(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`admin-watchdog-get:${ip}`, 60, 60_000);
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

  const db = createServiceRoleClient() ?? (await createClient());
  const statusFilter = req.nextUrl.searchParams.get("status");

  let query = db
    .from("watchdog_incidents")
    .select(
      "id, fingerprint, source, severity, category, title, summary, recommended_action, affected_route_or_feature, affected_user_id, occurrence_count, status, email_sent_at, created_at, last_seen_at"
    )
    .order("last_seen_at", { ascending: false })
    .limit(100);

  if (
    statusFilter === "open" ||
    statusFilter === "acknowledged" ||
    statusFilter === "resolved"
  ) {
    query = query.eq("status", statusFilter);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({
      incidents: [],
      summary: { open: 0, acknowledged: 0, resolved: 0, criticalOpen: 0 },
      tableReady: false,
      warning: "Unable to query incidents table.",
    });
  }

  const incidents = data ?? [];
  const summary = {
    open: incidents.filter((i) => i.status === "open").length,
    acknowledged: incidents.filter((i) => i.status === "acknowledged").length,
    resolved: incidents.filter((i) => i.status === "resolved").length,
    criticalOpen: incidents.filter(
      (i) => i.status === "open" && i.severity === "critical"
    ).length,
  };

  return NextResponse.json({
    incidents,
    summary,
    tableReady: true,
  });
}

export async function PATCH(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`admin-watchdog-patch:${ip}`, 30, 60_000);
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

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = watchdogPatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Valid incident id and status are required" },
      { status: 400 }
    );
  }

  const { id, status } = parsed.data;
  const db = createServiceRoleClient() ?? (await createClient());
  const { error } = await db
    .from("watchdog_incidents")
    .update({ status })
    .eq("id", id);

  if (error) {
    console.error("Admin watchdog PATCH error:", error);
    return NextResponse.json({ error: "Failed to update incident." }, { status: 500 });
  }

  await recordAdminAudit({
    actorUserId: auth.actor.userId,
    action: "watchdog.incident.status",
    targetType: "watchdog_incidents",
    targetId: id,
    details: { status },
  });

  return NextResponse.json({ ok: true, id, status });
}