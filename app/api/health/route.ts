import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ ok: false, status: "degraded", reason: "missing_supabase_env", timestamp: new Date().toISOString() }, { status: 503 });
  }
  try {
    const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await supabase.from("profiles").select("id").limit(1);
    if (error) {
      return NextResponse.json({ ok: false, status: "degraded", reason: error.message, timestamp: new Date().toISOString() }, { status: 503 });
    }
    return NextResponse.json({ ok: true, status: "healthy", service: "postoll", timestamp: new Date().toISOString() }, { status: 200 });
  } catch (err) {
    return NextResponse.json({ ok: false, status: "degraded", reason: err instanceof Error ? err.message : "health_check_failed", timestamp: new Date().toISOString() }, { status: 503 });
  }
}
