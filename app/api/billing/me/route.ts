// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/api-guard";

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

  // SECURITY: credits may only be added by a verified payment (Stripe webhook) or a
  // server-side grant. This endpoint previously let any logged-in user add free credits.
  return NextResponse.json(
    { error: "Credit purchases are not available yet." },
    { status: 403 }
  );
}
