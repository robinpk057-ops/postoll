"use client";

import { useEffect, useRef, useState } from "react";

type Definition = {
  kind: string;
  label: string;
  description: string;
  defaultInApp: boolean;
  defaultEmail: boolean;
};

type KindPrefs = { inApp?: boolean; email?: boolean };

type Prefs = {
  emailEnabled: boolean;
  inAppEnabled: boolean;
  kinds: Record<string, KindPrefs>;
};

function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-40 ${checked ? "bg-[#7C5CFF]" : "bg-zinc-700"}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${checked ? "left-[22px]" : "left-0.5"}`}
      />
    </button>
  );
}

export default function NotificationSettings() {
  const [defs, setDefs] = useState<Definition[]>([]);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/notifications/preferences", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not load notification settings.");
        if (!active) return;
        setDefs(data.definitions ?? []);
        setPrefs({
          emailEnabled: data.emailEnabled !== false,
          inAppEnabled: data.inAppEnabled !== false,
          kinds: data.kinds ?? {},
        });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Could not load notification settings.");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function save(next: Prefs, previous: Prefs) {
    setStatus("saving");
    setError(null);
    try {
      const res = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save your settings.");
      setStatus("saved");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setStatus("idle"), 2000);
    } catch (e) {
      setPrefs(previous);
      setStatus("idle");
      setError(e instanceof Error ? e.message : "Could not save your settings.");
    }
  }

  function update(mutator: (p: Prefs) => Prefs) {
    if (!prefs) return;
    const next = mutator(prefs);
    setPrefs(next);
    void save(next, prefs);
  }

  function kindValue(def: Definition, field: "inApp" | "email"): boolean {
    const v = prefs?.kinds[def.kind]?.[field];
    if (typeof v === "boolean") return v;
    return field === "inApp" ? def.defaultInApp : def.defaultEmail;
  }

  function setKind(kind: string, field: "inApp" | "email", value: boolean) {
    update((p) => ({
      ...p,
      kinds: { ...p.kinds, [kind]: { ...(p.kinds[kind] ?? {}), [field]: value } },
    }));
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Notifications</h2>
        <span className="text-xs text-zinc-400" aria-live="polite">
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved ✓" : ""}
        </span>
      </div>
      <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
        Choose how Postoll tells you when something needs your attention.
      </p>

      {error && (
        <p role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      )}

      {!prefs ? (
        !error && <div className="mt-4 h-24 animate-pulse rounded-xl bg-white/[0.04]" />
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-4 py-3">
              <div>
                <p className="text-sm font-semibold">In-app alerts</p>
                <p className="text-xs text-zinc-400">The bell at the top of every page</p>
              </div>
              <Toggle
                label="In-app alerts"
                checked={prefs.inAppEnabled}
                onChange={(v) => update((p) => ({ ...p, inAppEnabled: v }))}
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-4 py-3">
              <div>
                <p className="text-sm font-semibold">Email</p>
                <p className="text-xs text-zinc-400">Sent to your account email</p>
              </div>
              <Toggle
                label="Email notifications"
                checked={prefs.emailEnabled}
                onChange={(v) => update((p) => ({ ...p, emailEnabled: v }))}
              />
            </div>
          </div>

          <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
            {defs.map((def) => (
              <li key={def.kind} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{def.label}</p>
                  <p className="text-xs text-zinc-400">{def.description}</p>
                </div>
                <div className="flex shrink-0 items-center gap-5">
                  <label className="flex items-center gap-2 text-xs text-zinc-300">
                    <Toggle
                      label={`${def.label}: in-app`}
                      checked={kindValue(def, "inApp") && prefs.inAppEnabled}
                      disabled={!prefs.inAppEnabled}
                      onChange={(v) => setKind(def.kind, "inApp", v)}
                    />
                    In-app
                  </label>
                  <label className="flex items-center gap-2 text-xs text-zinc-300">
                    <Toggle
                      label={`${def.label}: email`}
                      checked={kindValue(def, "email") && prefs.emailEnabled}
                      disabled={!prefs.emailEnabled}
                      onChange={(v) => setKind(def.kind, "email", v)}
                    />
                    Email
                  </label>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
