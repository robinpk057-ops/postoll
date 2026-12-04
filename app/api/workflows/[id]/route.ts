// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { checkRateLimit, getClientIp } from "@/lib/security";

const workflowIdSchema = z.string().trim().min(1).max(128);

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit(`workflows-delete:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const { id: rawId } = await params;
    const parsedId = workflowIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ error: "Invalid workflow id" }, { status: 400 });
    }
    const id = parsedId.data;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: workflow } = await supabase
      .from("workflows")
      .select("id")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      console.error("Delete workflow error: missing Supabase service configuration");
      return NextResponse.json({ error: "Service configuration error" }, { status: 500 });
    }

    const admin = createServiceClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    await admin.from("workflow_schedule_runs").delete().eq("workflow_id", id);
    await admin.from("workflow_schedule_slots").delete().eq("workflow_id", id);
    await admin.from("workflow_accounts").delete().eq("workflow_id", id);
    await admin.from("workflow_settings").delete().eq("workflow_id", id);
    await admin.from("content").delete().eq("workflow_id", id).eq("user_id", user.id);

    const { error: delError } = await admin
      .from("workflows")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (delError) {
      console.error("Delete workflow query error:", delError);
      return NextResponse.json({ error: "Failed to delete workflow" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete workflow error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}