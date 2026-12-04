import { encryptTokenAes256Gcm, verifyOAuthStateToken, consumeOAuthNonceOnce } from "@/lib/security/tokenCrypto";
void encryptTokenAes256Gcm; void verifyOAuthStateToken; void consumeOAuthNonceOnce;
import { jsonErrorResponse } from "@/lib/security/errorResponse";
// Auth type: (a) user session via supabase.auth.getUser
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const deleteAccountSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
  })
  .strict();

export async function GET() {
  try {
    const supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "Please log in first." },
        { status: 401 }
      );
    }

    const { data: accounts, error } = await supabase
      .from("accounts")
      .select("id, platform, account_name, account_id, connected")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Accounts fetch error:", error);
      return jsonErrorResponse("Unable to load accounts.", 500, error);
    }

    return NextResponse.json({ accounts: accounts || [] });
  } catch (error) {
    console.error("Accounts GET error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Unable to load accounts.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "Please log in first." },
        { status: 401 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = deleteAccountSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Account ID is required." },
        { status: 400 }
      );
    }

    const { error } = await supabase
      .from("accounts")
      .delete()
      .eq("id", parsed.data.id)
      .eq("user_id", user.id);

    if (error) {
      console.error("Account disconnect error:", error);
      return jsonErrorResponse("Unable to load accounts.", 500, error);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Accounts DELETE error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to disconnect account.",
      },
      { status: 500 }
    );
  }
}