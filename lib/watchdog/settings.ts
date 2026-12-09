import { createServiceRoleClient } from "@/lib/security/guards";
import type { IncidentCategory, IncidentSeverity } from "./types";

export const NOTIFICATION_SETTINGS_KEY = "admin.notification_settings";

export interface ProjectNotificationSettings {
  emailEnabled: boolean;
  alertEmail: string;
  webhookUrl: string;
  minSeverity: IncidentSeverity;
  categories: Record<IncidentCategory, boolean>;
}

export function getDefaultNotificationSettings(): ProjectNotificationSettings {
  return {
    emailEnabled: true,
    alertEmail: process.env.WATCHDOG_ALERT_EMAIL?.trim() || "",
    webhookUrl: "",
    minSeverity: "warning",
    categories: {
      ai_generation: true,
      publishing: true,
      oauth_token: true,
      quota_limit: true,
      billing_credits: true,
      security: true,
      frontend_route: true,
    },
  };
}

export function normalizeNotificationSettings(
  raw: unknown
): ProjectNotificationSettings {
  const defaults = getDefaultNotificationSettings();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  const rawCats =
    obj.categories && typeof obj.categories === "object" && !Array.isArray(obj.categories)
      ? (obj.categories as Record<string, unknown>)
      : {};

  const minSeverity: IncidentSeverity =
    obj.minSeverity === "info" ||
    obj.minSeverity === "warning" ||
    obj.minSeverity === "critical"
      ? obj.minSeverity
      : defaults.minSeverity;

  return {
    emailEnabled:
      typeof obj.emailEnabled === "boolean" ? obj.emailEnabled : defaults.emailEnabled,
    alertEmail:
      typeof obj.alertEmail === "string" && obj.alertEmail.trim()
        ? obj.alertEmail.trim()
        : defaults.alertEmail,
    webhookUrl:
      typeof obj.webhookUrl === "string" ? obj.webhookUrl.trim() : defaults.webhookUrl,
    minSeverity,
    categories: {
      ai_generation:
        typeof rawCats.ai_generation === "boolean"
          ? rawCats.ai_generation
          : defaults.categories.ai_generation,
      publishing:
        typeof rawCats.publishing === "boolean"
          ? rawCats.publishing
          : defaults.categories.publishing,
      oauth_token:
        typeof rawCats.oauth_token === "boolean"
          ? rawCats.oauth_token
          : defaults.categories.oauth_token,
      quota_limit:
        typeof rawCats.quota_limit === "boolean"
          ? rawCats.quota_limit
          : defaults.categories.quota_limit,
      billing_credits:
        typeof rawCats.billing_credits === "boolean"
          ? rawCats.billing_credits
          : defaults.categories.billing_credits,
      security:
        typeof rawCats.security === "boolean"
          ? rawCats.security
          : defaults.categories.security,
      frontend_route:
        typeof rawCats.frontend_route === "boolean"
          ? rawCats.frontend_route
          : defaults.categories.frontend_route,
    },
  };
}

export async function loadNotificationSettings(): Promise<ProjectNotificationSettings> {
  const db = createServiceRoleClient();
  if (!db) return getDefaultNotificationSettings();

  const { data } = await db
    .from("site_content")
    .select("content")
    .eq("section_key", NOTIFICATION_SETTINGS_KEY)
    .maybeSingle();

  return normalizeNotificationSettings(data?.content);
}

export async function saveNotificationSettings(
  next: ProjectNotificationSettings
): Promise<{ ok: boolean; error?: string }> {
  const db = createServiceRoleClient();
  if (!db) {
    return { ok: false, error: "Service role client unavailable" };
  }

  const normalized = normalizeNotificationSettings(next);
  const { error } = await db.from("site_content").upsert(
    {
      section_key: NOTIFICATION_SETTINGS_KEY,
      page_slug: "admin",
      label: "Project Notification Settings",
      content: normalized,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "section_key" }
  );

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
