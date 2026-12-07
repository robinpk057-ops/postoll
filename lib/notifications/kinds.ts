// Notification types and delivery rules. Pure: no network, no React.

export type NotificationKind = "login_expired" | "plan_limit";

export type KindDefinition = {
  label: string;
  description: string;
  defaultInApp: boolean;
  defaultEmail: boolean;
};

export const NOTIFICATION_KINDS: Record<NotificationKind, KindDefinition> = {
  login_expired: {
    label: "Social login expired",
    description: "A connected account needs reconnecting before it can post.",
    defaultInApp: true,
    defaultEmail: true,
  },
  plan_limit: {
    label: "Plan limit reached",
    description: "A workflow was skipped because it is over your plan's limit.",
    defaultInApp: true,
    defaultEmail: true,
  },
};

export function isKnownKind(kind: string): kind is NotificationKind {
  return Object.prototype.hasOwnProperty.call(NOTIFICATION_KINDS, kind);
}

export type KindPrefs = { inApp?: boolean; email?: boolean };

export type StoredPrefs = {
  email_enabled?: boolean | null;
  in_app_enabled?: boolean | null;
  kinds?: Record<string, KindPrefs> | null;
} | null;

/** Decide where a notification of this kind should go for this user. */
export function resolveDelivery(
  prefs: StoredPrefs | undefined,
  kind: NotificationKind
): { inApp: boolean; email: boolean } {
  const def = NOTIFICATION_KINDS[kind];
  const k = prefs?.kinds?.[kind];
  const inApp = prefs?.in_app_enabled !== false && (k?.inApp ?? def.defaultInApp);
  const email = prefs?.email_enabled !== false && (k?.email ?? def.defaultEmail);
  return { inApp, email };
}

/** Keep only known kinds and boolean flags from untrusted input. */
export function sanitizeKinds(input: unknown): Record<string, KindPrefs> {
  const out: Record<string, KindPrefs> = {};
  if (!input || typeof input !== "object") return out;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!isKnownKind(key) || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const entry: KindPrefs = {};
    if (typeof v.inApp === "boolean") entry.inApp = v.inApp;
    if (typeof v.email === "boolean") entry.email = v.email;
    out[key] = entry;
  }
  return out;
}

/** Only same-site paths may be used as notification links. */
export function safeInternalPath(path: string | null | undefined): string | null {
  const p = (path || "").trim();
  if (!p.startsWith("/") || p.startsWith("//")) return null;
  return p.slice(0, 300);
}
