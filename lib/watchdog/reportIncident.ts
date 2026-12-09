import { createServiceRoleClient } from "@/lib/security/guards";
import { sendWatchdogAlertEmail } from "./mailer";
import { loadNotificationSettings } from "./settings";
import type { IncidentSeverity, WatchdogIncidentDraft } from "./types";

const SEVERITY_RANK: Record<IncidentSeverity, number> = {
  info: 1,
  warning: 2,
  critical: 3,
};

export async function reportProjectIncident(
  incident: WatchdogIncidentDraft,
  options?: { forceNotify?: boolean }
): Promise<{ ok: boolean; emailed: boolean; webhookSent: boolean }> {
  const db = createServiceRoleClient();
  const settings = await loadNotificationSettings();
  const nowIso = new Date().toISOString();

  let occurrenceCount = 1;

  if (db) {
    const { data: existing } = await db
      .from("watchdog_incidents")
      .select("id, occurrence_count")
      .eq("fingerprint", incident.fingerprint)
      .eq("status", "open")
      .maybeSingle();

    if (existing?.id) {
      occurrenceCount = Number(existing.occurrence_count || 1) + 1;
      await db
        .from("watchdog_incidents")
        .update({
          severity: incident.severity,
          title: incident.title,
          summary: incident.summary,
          recommended_action: incident.recommendedAction,
          affected_route_or_feature: incident.affectedRouteOrFeature ?? null,
          occurrence_count: occurrenceCount,
          last_seen_at: nowIso,
        })
        .eq("id", existing.id);
    } else {
      await db.from("watchdog_incidents").insert({
        fingerprint: incident.fingerprint,
        source: incident.source,
        severity: incident.severity,
        category: incident.category,
        title: incident.title,
        summary: incident.summary,
        recommended_action: incident.recommendedAction,
        affected_route_or_feature: incident.affectedRouteOrFeature ?? null,
        affected_user_id: incident.affectedUserId ?? null,
        occurrence_count: 1,
        status: "open",
        created_at: nowIso,
        last_seen_at: nowIso,
      });
    }
  }

  const categoryAllowed = settings.categories[incident.category] !== false;
  const severityAllowed =
    SEVERITY_RANK[incident.severity] >= SEVERITY_RANK[settings.minSeverity];
  const shouldNotify =
    options?.forceNotify === true || (categoryAllowed && severityAllowed);

  let emailed = false;
  let webhookSent = false;

  if (shouldNotify && settings.emailEnabled) {
    const mailRes = await sendWatchdogAlertEmail(incident, {
      occurrenceCount,
      toEmailOverride: settings.alertEmail || undefined,
    });
    emailed = mailRes.sent;
  }

  if (shouldNotify && settings.webhookUrl) {
    try {
      const hookRes = await fetch(settings.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: `**[Postoll ${incident.severity.toUpperCase()}]** (${incident.category}) ${incident.title}\n${incident.summary}\nRoute: ${incident.affectedRouteOrFeature || "N/A"}`,
          text: `[Postoll ${incident.severity.toUpperCase()}] (${incident.category}) ${incident.title} — ${incident.summary}`,
        }),
      });
      webhookSent = hookRes.ok;
    } catch {
      webhookSent = false;
    }
  }

  if (emailed && db) {
    await db
      .from("watchdog_incidents")
      .update({ email_sent_at: nowIso })
      .eq("fingerprint", incident.fingerprint)
      .eq("status", "open");
  }

  return { ok: true, emailed, webhookSent };
}
