// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { NOTIFICATION_KINDS, sanitizeKinds } from "@/lib/notifications/kinds";

const updateSchema = z
  .object({
    emailEnabled: z.boolean(),
    inAppEnabled: z.boolean(),
    kinds: z.record(z.string(), z.unknown()),
  })
  .strict();

const definitions = Object.entries(NOTIFICATION_KINDS).map(([kind, d]) => ({
  kind,
  label: d.label,
  description: d.description,
  defaultInApp: d.defaultInApp,
  defaultEmail: d.defaultEmail,
}));

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data, error } = await supabase
      .from("notification_preferences")
      .select("email_enabled, in_app_enabled, kinds")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) console.error("notification prefs GET error:", error);

    return NextResponse.json({
      emailEnabled: data?.email_enabled !== false,
      inAppEnabled: data?.in_app_enabled !== false,
      kinds: sanitizeKinds(data?.kinds),
      definitions,
    });
  } catch (err) {
    console.error("notification prefs GET failed:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = updateSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid notification settings." }, { status: 400 });
    }

    const { error } = await supabase.from("notification_preferences").upsert(
      {
        user_id: user.id,
        email_enabled: parsed.data.emailEnabled,
        in_app_enabled: parsed.data.inAppEnabled,
        kinds: sanitizeKinds(parsed.data.kinds),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) {
      console.error("notification prefs PUT error:", error);
      return NextResponse.json({ error: "Could not save your settings." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("notification prefs PUT failed:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
