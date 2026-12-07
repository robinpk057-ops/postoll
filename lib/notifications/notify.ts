import type { SupabaseClient } from "@supabase/supabase-js";
import {
  resolveDelivery,
  safeInternalPath,
  type NotificationKind,
  type StoredPrefs,
} from "./kinds";

export type NotifyInput = {
  userId: string;
  kind: NotificationKind;
  severity?: "info" | "warning" | "critical";
  title: string;
  body?: string;
  actionUrl?: string;
  actionLabel?: string;
  /** Same key for the same user = only one notification. Include a time bucket to allow repeats. */
  dedupeKey?: string;
};

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://postoll.com").replace(/\/$/, "");

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildEmailHtml(input: NotifyInput, actionPath: string | null): string {
  const badge =
    input.severity === "critical" ? "#dc2626" : input.severity === "warning" ? "#d97706" : "#7c5cff";
  const button =
    actionPath && input.actionLabel
      ? `<a href="${SITE}${escapeHtml(actionPath)}" style="display:inline-block;background:#7c5cff;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:10px;margin-top:8px;">${escapeHtml(input.actionLabel)}</a>`
      : "";
  return `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111827;">
      <p style="font-size:12px;font-weight:700;text-transform:uppercase;color:${badge};margin:0 0 8px;">Postoll</p>
      <h2 style="margin:0 0 12px;font-size:20px;">${escapeHtml(input.title)}</h2>
      ${input.body ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#374151;">${escapeHtml(input.body)}</p>` : ""}
      ${button}
      <p style="margin:24px 0 0;font-size:12px;color:#6b7280;">
        You get this because of your notification settings.
        <a href="${SITE}/settings#notifications" style="color:#7c5cff;">Change them</a>.
      </p>
    </div>`;
}

async function sendEmail(to: string, input: NotifyInput, actionPath: string | null): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return false;
  const from =
    process.env.NOTIFY_FROM_EMAIL?.trim() ||
    process.env.RESEND_FROM_EMAIL?.trim() ||
    "Postoll <onboarding@resend.dev>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      subject: input.title,
      html: buildEmailHtml(input, actionPath),
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error("Notification email failed:", res.status, text.slice(0, 300));
    return false;
  }
  return true;
}

/**
 * Create an in-app notification and, if the user wants it, an email.
 * Never throws: a notification problem must not break publishing.
 */
export async function notifyUser(admin: SupabaseClient, input: NotifyInput): Promise<void> {
  try {
    const { data: prefs } = await admin
      .from("notification_preferences")
      .select("email_enabled, in_app_enabled, kinds")
      .eq("user_id", input.userId)
      .maybeSingle();

    const delivery = resolveDelivery(prefs as StoredPrefs, input.kind);
    if (!delivery.inApp && !delivery.email) return;

    const actionPath = safeInternalPath(input.actionUrl);
    const { data: row, error } = await admin
      .from("notifications")
      .insert({
        user_id: input.userId,
        kind: input.kind,
        severity: input.severity ?? "info",
        title: input.title.slice(0, 160),
        body: input.body ? input.body.slice(0, 600) : null,
        action_url: actionPath,
        action_label: actionPath ? (input.actionLabel || "Open").slice(0, 40) : null,
        dedupe_key: input.dedupeKey ?? null,
        // If the user turned in-app off, keep the row (for de-duplication) but mark it read.
        read_at: delivery.inApp ? null : new Date().toISOString(),
      })
      .select("id")
      .single();

    if (error) {
      // 23505 = already notified for this key; anything else is logged and ignored.
      if (error.code !== "23505") console.error("notifyUser insert failed:", error);
      return;
    }

    if (!delivery.email || !row?.id) return;

    const { data: userData } = await admin.auth.admin.getUserById(input.userId);
    const to = userData?.user?.email;
    if (!to) return;

    if (await sendEmail(to, input, actionPath)) {
      await admin
        .from("notifications")
        .update({ email_sent_at: new Date().toISOString() })
        .eq("id", row.id);
    }
  } catch (err) {
    console.error("notifyUser failed:", err);
  }
}
