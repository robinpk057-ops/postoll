// Auth type: (b) cron secret via verifyCronSecret
import { decryptTokenAes256Gcm, encryptTokenAes256Gcm } from "@/lib/security/tokenCrypto";
import { verifyCronSecret } from "@/lib/security/cron";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getMetaGraphBaseUrl, refreshMetaTokenDailyIfNeeded, handleNeedsReauthAccount } from "@/lib/meta/graphHardening";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Missing Supabase config" }, { status: 500 });
  }

  const supabaseAdmin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: accounts } = await supabaseAdmin
    .from("accounts")
    .select("id, user_id, platform, access_token, expires_at")
    .in("platform", ["facebook", "instagram"]);

  let refreshedCount = 0;
  let reauthCount = 0;

  for (const acc of accounts ?? []) {
    if (!acc.access_token) continue;
    const res = await refreshMetaTokenDailyIfNeeded({
      accountId: String(acc.id),
      accessToken: decryptTokenAes256Gcm(String(acc.access_token)),
      expiresAtIso: acc.expires_at ? String(acc.expires_at) : null,
      persistRefreshedToken: async (accountId, nextToken, expiresInSec) => {
        const nextExpiry = new Date(Date.now() + expiresInSec * 1000).toISOString();
        await supabaseAdmin
          .from("accounts")
          .update({ access_token: nextToken, expires_at: nextExpiry, needs_reauth: false })
          .eq("id", accountId);
      },
      markNeedsReauth: async (accountId, reason) => {
        await handleNeedsReauthAccount({
          supabaseAdmin,
          userId: String(acc.user_id),
          accountId,
          reason,
        });
      },
    });
    if (res.refreshed) refreshedCount += 1;
    if (res.needsReauth) reauthCount += 1;
  }

  return NextResponse.json({
    ok: true,
    graphBaseUrl: getMetaGraphBaseUrl(),
    refreshedCount,
    reauthCount,
  });
}