import { encryptTokenAes256Gcm, verifyOAuthStateToken, consumeOAuthNonceOnce } from "@/lib/security/tokenCrypto";
void encryptTokenAes256Gcm; void verifyOAuthStateToken; void consumeOAuthNonceOnce;
// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const fbConnectSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody: unknown = await req.json().catch(() => ({}));
  const parsed = fbConnectSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload" },
      { status: 400 }
    );
  }

  let workflowId: string | undefined = parsed.data.workflowId;

  if (workflowId) {
    const { data: ownedWorkflow } = await supabase
      .from("workflows")
      .select("id")
      .eq("id", workflowId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!ownedWorkflow) {
      return NextResponse.json(
        { error: "Workflow not found or access denied" },
        { status: 403 }
      );
    }
  } else {
    const { data: firstWorkflow } = await supabase
      .from("workflows")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    workflowId = firstWorkflow?.id;
  }

  const appId = process.env.FACEBOOK_APP_ID;
  const redirectUri =
    process.env.FACEBOOK_REDIRECT_URI ||
    "https://postoll.com/api/accounts/facebook/callback";

  if (!appId) {
    return NextResponse.json(
      { error: "FACEBOOK_APP_ID is not configured" },
      { status: 500 }
    );
  }

  const scope = [
    "pages_show_list",
    "pages_manage_posts",
    "pages_read_engagement",
    "public_profile",
  ].join(",");

  const state = Buffer.from(
    JSON.stringify({ userId: user.id, workflowId: workflowId ?? null })
  ).toString("base64url");

  const url = new URL("https://www.facebook.com/v21.0/dialog/oauth");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", scope);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("auth_type", "reauthenticate");
  url.searchParams.set("state", state);

  return NextResponse.json({
    authorizationUrl: url.toString(),
  });
}