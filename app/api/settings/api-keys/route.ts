// Auth type: (a) user session via supabase.auth.getUser
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";
import { generateApiKey } from "@/lib/api-keys";

const createKeySchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

const revokeKeySchema = z
  .object({
    id: z.string().trim().min(1).max(128),
  })
  .strict();

export async function GET(req: Request) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`api-keys-get:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("api_keys")
    .select("id, name, key_prefix, created_at, last_used_at, revoked_at")
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("api-keys GET error:", error);
    return NextResponse.json({ error: "Failed to load API keys." }, { status: 500 });
  }

  return NextResponse.json({ keys: data ?? [] });
}

export async function POST(req: Request) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`api-keys-post:${ip}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody: unknown = await req.json().catch(() => ({}));
  const parsed = createKeySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid API key request." }, { status: 400 });
  }

  const name = parsed.data.name || "Default";
  const { raw, prefix, hash } = generateApiKey();

  // Store only key_hash and key_prefix; raw secret is returned once and never persisted.
  const { data, error } = await supabase
    .from("api_keys")
    .insert({
      user_id: user.id,
      name,
      key_hash: hash,
      key_prefix: prefix,
    })
    .select("id, name, key_prefix, created_at")
    .single();

  if (error) {
    console.error("api-keys POST error:", error);
    return NextResponse.json({ error: "Failed to create API key." }, { status: 500 });
  }

  return NextResponse.json({
    key: data,
    secret: raw,
    message: "Copy this key now. You will not see it again.",
  });
}

export async function DELETE(req: Request) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(`api-keys-delete:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody: unknown = await req.json().catch(() => null);
  const parsed = revokeKeySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const { data: revoked, error } = await supabase
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("api-keys DELETE error:", error);
    return NextResponse.json({ error: "Failed to revoke API key." }, { status: 500 });
  }

  if (!revoked) {
    return NextResponse.json({ error: "API key not found." }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}