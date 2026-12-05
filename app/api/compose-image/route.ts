// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

const composeImageSchema = z.record(z.string(), z.unknown());

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit(`compose-image:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = composeImageSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Invalid compose-image request." },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error:
          "Image composition is not implemented yet. Use the generated creative directly for now.",
      },
      { status: 501 }
    );
  } catch (error) {
    console.error("[Postoll] Compose image error:", error);
    return NextResponse.json(
      { success: false, error: "Invalid compose-image request." },
      { status: 400 }
    );
  }
}