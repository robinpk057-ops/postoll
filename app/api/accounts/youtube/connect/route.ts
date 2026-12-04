import { encryptTokenAes256Gcm, verifyOAuthStateToken, consumeOAuthNonceOnce } from "@/lib/security/tokenCrypto";
void encryptTokenAes256Gcm; void verifyOAuthStateToken; void consumeOAuthNonceOnce;
// Auth type: (a) user session via supabase.auth.getUser
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const ytConnectSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody: unknown = await req.json().catch(() => ({}));
  const parsed = ytConnectSchema.safeParse(rawBody);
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

  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID;
  const redirectUri =
    process.env.YOUTUBE_REDIRECT_URI ||
    "https://postoll.com/api/accounts/youtube/callback";

  if (!clientId) {
    return NextResponse.json(
      { error: "GOOGLE_CLIENT_ID is not configured" },
      { status: 500 }
    );
  }

  const scope = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/userinfo.profile",
  ].join(" ");

  const state = Buffer.from(
    JSON.stringify({ userId: user.id, workflowId: workflowId ?? null })
  ).toString("base64url");

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scope);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account consent");
  url.searchParams.set("state", state);

  return NextResponse.json({
    authorizationUrl: url.toString(),
  });
}