// Auth type: (a) user session (admin-only via verifyAdminRequest)
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";
import {
  isSameOrigin,
  recordAdminAudit,
  verifyAdminRequest,
} from "@/lib/security/guards";

const ALLOWED_KEYS = ["home.hero", "home.stats", "home.stories", "app.banner"] as const;

const cmsUpdateSchema = z
  .object({
    section_key: z.enum(ALLOWED_KEYS),
    content: z.record(z.string(), z.unknown()),
  })
  .strict();

export async function GET(request: Request) {
  const ip = getClientIp(request.headers);
  const rl = await checkRateLimit(`admin-cms-get:${ip}`, 60, 60_000);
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

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("site_content")
    .select("section_key, page_slug, label, content, updated_at")
    .order("section_key", { ascending: true });

  if (error) {
    console.error("Admin CMS GET error:", error);
    return NextResponse.json({ error: "Failed to load CMS sections." }, { status: 500 });
  }

  return NextResponse.json({ sections: data ?? [] });
}

export async function PUT(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const ip = getClientIp(request.headers);
  const rl = await checkRateLimit(`admin-cms-put:${ip}`, 30, 60_000);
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
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = cmsUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid CMS payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { section_key, content } = parsed.data;
  const supabase = await createClient();
  if (section_key === "home.stories") {
    // New section: create its row the first time so the update below has something to change.
    const { data: existing } = await supabase.from("site_content").select("section_key").eq("section_key", section_key).maybeSingle();
    if (!existing) {
      const { error: insertError } = await supabase.from("site_content").insert({ section_key, page_slug: "home", label: "Home success stories", content: { items: [] } });
      if (insertError) console.error("Admin CMS stories row create error:", insertError);
    }
  }
  const { data, error } = await supabase
    .from("site_content")
    .update({
      content,
      updated_at: new Date().toISOString(),
      updated_by: auth.actor.userId,
    })
    .eq("section_key", section_key)
    .select("section_key, page_slug, label, content, updated_at")
    .single();

  if (error) {
    console.error("Admin CMS PUT error:", error);
    return NextResponse.json({ error: "Failed to update CMS section." }, { status: 500 });
  }

  await recordAdminAudit({
    actorUserId: auth.actor.userId,
    action: "cms.section.update",
    targetType: "site_content",
    targetId: section_key,
    details: { updatedKeys: Object.keys(content) },
  });

  revalidatePath("/");
  revalidatePath("/admin");

  return NextResponse.json({ section: data });
}