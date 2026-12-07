// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const markReadSchema = z
  .object({
    ids: z.array(z.string().uuid()).max(50).optional(),
    all: z.boolean().optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const limitParam = Number(req.nextUrl.searchParams.get("limit") || 15);
    const limit = Math.min(Math.max(Number.isFinite(limitParam) ? limitParam : 15, 1), 50);

    const [{ data, error }, { count }] = await Promise.all([
      supabase
        .from("notifications")
        .select("id, kind, severity, title, body, action_url, action_label, read_at, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(limit),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .is("read_at", null),
    ]);

    if (error) {
      // Never break the header if the table is missing or unreachable.
      console.error("notifications GET error:", error);
      return NextResponse.json({ notifications: [], unread: 0 });
    }
    return NextResponse.json({ notifications: data ?? [], unread: count ?? 0 });
  } catch (err) {
    console.error("notifications GET failed:", err);
    return NextResponse.json({ notifications: [], unread: 0 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = markReadSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success || (!parsed.data.all && !parsed.data.ids?.length)) {
      return NextResponse.json({ error: "Nothing to mark as read." }, { status: 400 });
    }

    let query = supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .is("read_at", null);
    if (!parsed.data.all) query = query.in("id", parsed.data.ids ?? []);

    const { error } = await query;
    if (error) {
      console.error("notifications mark-read error:", error);
      return NextResponse.json({ error: "Could not update notifications." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("notifications POST failed:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
