// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";

const addCreditsSchema = z
  .object({
    credits: z.number().int().min(1).max(10000),
    note: z.string().trim().max(200).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedUser(req, {
    routeName: "billing-me-get",
    maxRequests: 60,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;

  let { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("id, email, full_name, username, credits")
    .eq("id", user.id)
    .maybeSingle();

  if (profErr) {
    console.error("billing/me GET profile error:", profErr);
    return NextResponse.json({ error: "Failed to load billing profile." }, { status: 500 });
  }

  if (!profile) {
    const { data: created, error: insErr } = await supabase
      .from("profiles")
      .insert({
        id: user.id,
        email: user.email ? user.email.toLowerCase() : null,
        full_name:
          user.user_metadata?.full_name ||
          (user.email ? user.email.split("@")[0] : "User"),
        credits: 25,
      })
      .select("id, email, full_name, username, credits")
      .single();

    if (insErr) {
      console.error("billing/me create profile error:", insErr);
      return NextResponse.json({ error: "Failed to initialize billing profile." }, { status: 500 });
    }
    profile = created;
  }

  const { data: transactions } = await supabase
    .from("credit_transactions")
    .select("id, reason, delta, balance_after, note, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(10);

  return NextResponse.json({
    ok: true,
    userId: user.id,
    credits: typeof profile?.credits === "number" ? profile.credits : 0,
    profile,
    transactions: transactions || [],
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUser(req, {
    routeName: "billing-me-post",
    maxRequests: 20,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const { user, supabase } = auth;
  const rawBody: unknown = await req.json().catch(() => null);
  const parsed = addCreditsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid whole number of credits between 1 and 10,000." },
      { status: 400 }
    );
  }

  const creditsToAdd = parsed.data.credits;
  const note = parsed.data.note || "Credit bundle purchase";

  const { data: rows, error: rpcErr } = await supabase.rpc("add_credits", {
    p_user_id: user.id,
    p_amount: creditsToAdd,
    p_reason: "purchase",
    p_note: note,
  });

  const result = Array.isArray(rows) ? rows[0] : rows;
  if (rpcErr || !result?.ok) {
    console.error("billing/me add_credits error:", rpcErr || result);
    return NextResponse.json(
      { error: "Failed to add credits." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    credits: result.balance_after,
    added: creditsToAdd,
  });
}