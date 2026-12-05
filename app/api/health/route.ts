// Auth type: (e) PUBLIC_ROUTE minimal liveness response, no secrets
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ status: "degraded", lastHeartbeatAgeSeconds: null }, { status: 503, headers: { "Cache-Control": "public, max-age=15, s-maxage=15" } });
  }

  try {
    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { error: dbErr } = await supabase.from("profiles").select("id").limit(1);
    if (dbErr) {
      return NextResponse.json({ status: "degraded", lastHeartbeatAgeSeconds: null }, { status: 503, headers: { "Cache-Control": "public, max-age=15, s-maxage=15" } });
    }

    const { data: hbRow } = await supabase
      .from("watchdog_incidents")
      .select("last_seen_at")
      .eq("fingerprint", "scheduler:heartbeat")
      .maybeSingle();

    const lastSeenMs = hbRow?.last_seen_at ? Date.parse(String(hbRow.last_seen_at)) : NaN;
    const ageSeconds = Number.isFinite(lastSeenMs)
      ? Math.max(0, Math.floor((Date.now() - lastSeenMs) / 1000))
      : null;

    const healthy = ageSeconds !== null && ageSeconds <= 15 * 60;
    return NextResponse.json({ status: healthy ? "ok" : "degraded", lastHeartbeatAgeSeconds: ageSeconds }, { status: healthy ? 200 : 503, headers: { "Cache-Control": "public, max-age=15, s-maxage=15" } });
  } catch {
    return NextResponse.json({ status: "degraded", lastHeartbeatAgeSeconds: null }, { status: 503, headers: { "Cache-Control": "public, max-age=15, s-maxage=15" } });
  }
}