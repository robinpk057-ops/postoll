"use client";

import { useMemo, useState } from "react";

export type HistoryItem = {
  id: string;
  title: string | null;
  idea: string | null;
  caption: string | null;
  hashtags: string[] | string | null;
  image_url: string | null;
  status: string | null;
  scheduled_at: string | null;
  published_at: string | null;
  created_at: string;
};

export type HistoryPlatformResult = {
  platform: string;
  status: "posted" | "failed" | "skipped";
  category: "user" | "system" | null;
  message: string | null;
  action: string | null;
  detail?: string | null;
};

export type HistoryRun = {
  content_id: string | null;
  status: string | null;
  error_message: string | null;
  created_at: string;
  platform_results: HistoryPlatformResult[] | null;
};

const PAGE_SIZE = 10;

const PLATFORM_NAMES: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
};
const platformName = (p: string) =>
  PLATFORM_NAMES[(p || "").toLowerCase()] ?? (p ? p.charAt(0).toUpperCase() + p.slice(1) : "Platform");

function isVideoUrl(url: string | null) {
  return !!url && /\.(mp4|mov|webm|m4v|ogg)(\?|$)/i.test(url);
}

function textOf(item: HistoryItem) {
  const main = (item.caption || item.title || item.idea || "").trim();
  const tags = Array.isArray(item.hashtags)
    ? item.hashtags.map((t) => String(t).trim()).filter(Boolean).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ")
    : "";
  return [main, tags].filter(Boolean).join(" ") || "No text";
}

/** "3 days", "5 hours", "just now" */
export function formatDuration(fromIso: string, now = Date.now()) {
  const ms = Math.max(0, now - new Date(fromIso).getTime());
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${days} day${days === 1 ? "" : "s"}`;
  const months = Math.floor(days / 30);
  return `${months} month${months === 1 ? "" : "s"}`;
}

type Tone = "ok" | "warn" | "bad" | "info";
const TONE: Record<Tone, string> = {
  ok: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  warn: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  bad: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  info: "bg-sky-500/15 text-sky-300 border-sky-500/30",
};

function overall(item: HistoryItem, run?: HistoryRun): { label: string; tone: Tone } {
  const results = run?.platform_results ?? [];
  if (results.length > 0) {
    const posted = results.filter((r) => r.status === "posted").length;
    if (posted === results.length) return { label: "Published", tone: "ok" };
    if (posted > 0) return { label: `Published ${posted}/${results.length}`, tone: "warn" };
    return { label: "Failed", tone: "bad" };
  }
  const s = (item.status || "queued").toLowerCase();
  if (s === "published") return { label: "Published", tone: "ok" };
  if (s === "failed" || s === "error" || run?.status === "failed") return { label: "Failed", tone: "bad" };
  if (s === "publishing") return { label: "Publishing…", tone: "info" };
  return { label: "Scheduled", tone: "info" };
}

export default function WorkflowHistory(props: {
  items: HistoryItem[];
  runs: HistoryRun[];
  createdAt: string;
  active: boolean;
}) {
  const { items, runs, createdAt, active } = props;
  const [shown, setShown] = useState(PAGE_SIZE);

  const runByContent = useMemo(() => {
    const m = new Map<string, HistoryRun>();
    for (const r of runs) if (r.content_id && !m.has(r.content_id)) m.set(r.content_id, r); // runs are newest-first
    return m;
  }, [runs]);

  const stats = useMemo(() => {
    let published = 0, failed = 0, upcoming = 0;
    for (const it of items) {
      const o = overall(it, runByContent.get(it.id));
      if (o.tone === "ok" || o.tone === "warn") published++;
      else if (o.tone === "bad") failed++;
      else upcoming++;
    }
    return { published, failed, upcoming };
  }, [items, runByContent]);

  const since = new Date(createdAt);

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { k: "Published", v: stats.published, tone: "text-emerald-300" },
          { k: "Needs attention", v: stats.failed, tone: stats.failed ? "text-rose-300" : "" },
          { k: "Upcoming", v: stats.upcoming, tone: "text-sky-300" },
          { k: active ? "Running for" : "Created", v: `${formatDuration(createdAt)}${active ? "" : " ago"}`, tone: "" },
        ].map((c) => (
          <div key={c.k} className="rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--border)" }}>
            <p className="text-[11px]" style={{ color: "var(--muted)" }}>{c.k}</p>
            <p className={`mt-0.5 text-lg font-bold ${c.tone}`}>{c.v}</p>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[11px]" style={{ color: "var(--muted)" }}>
        Created {since.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
      </p>

      <h3 className="mt-4 text-sm font-bold">Post history ({items.length})</h3>

      {items.length === 0 ? (
        <p className="mt-2 text-xs" style={{ color: "var(--muted)" }}>No posts for this workflow yet.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {items.slice(0, shown).map((item) => {
            const run = runByContent.get(item.id);
            const o = overall(item, run);
            const when = new Date(item.published_at || item.scheduled_at || item.created_at);
            const results = run?.platform_results ?? [];
            const problems = results.filter((r) => r.status !== "posted");
            const legacyError = results.length === 0 && o.tone === "bad" ? run?.error_message : null;
            return (
              <li key={item.id} className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}>
                <div className="flex gap-3">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-white/5">
                    {item.image_url &&
                      (isVideoUrl(item.image_url) ? (
                        <video src={item.image_url} preload="metadata" muted className="h-full w-full object-cover" />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.image_url} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                      ))}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${TONE[o.tone]}`}>{o.label}</span>
                      <span className="text-[11px]" style={{ color: "var(--muted)" }}>
                        {item.published_at ? "Posted" : "Scheduled"} · {when.toLocaleDateString(undefined, { day: "numeric", month: "short" })},{" "}
                        {when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-xs font-medium">{textOf(item)}</p>
                  </div>
                </div>

                {results.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {results.map((r, i) => (
                      <span
                        key={`${r.platform}-${i}`}
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          r.status === "posted" ? TONE.ok : r.status === "skipped" ? TONE.warn : TONE.bad
                        }`}
                      >
                        {r.status === "posted" ? "✓" : r.status === "skipped" ? "–" : "✕"} {platformName(r.platform)}
                      </span>
                    ))}
                  </div>
                )}

                {problems.length > 0 && (
                  <details className="mt-2.5 rounded-lg border px-3 py-2 text-xs" style={{ borderColor: "var(--border)" }}>
                    <summary className="cursor-pointer font-semibold">
                      Why didn&apos;t it post everywhere? ({problems.length})
                    </summary>
                    <div className="mt-2 space-y-2.5">
                      {problems.map((r, i) => (
                        <div key={`${r.platform}-p-${i}`}>
                          <p className="font-semibold">
                            {platformName(r.platform)}{" "}
                            <span className={`ml-1 rounded-full border px-2 py-0.5 text-[10px] ${r.category === "system" ? TONE.info : TONE.warn}`}>
                              {r.category === "system" ? "Our side, no action needed" : "Needs your action"}
                            </span>
                          </p>
                          {r.message && <p className="mt-0.5" style={{ color: "var(--muted)" }}>{r.message}</p>}
                          {r.action && <p className="mt-0.5">{r.category === "system" ? "What happens next: " : "What to do: "}<span style={{ color: "var(--muted)" }}>{r.action}</span></p>}
                          {r.detail && (
                            <details className="mt-1">
                              <summary className="cursor-pointer text-[11px]" style={{ color: "var(--muted)" }}>Technical details</summary>
                              <code className="mt-1 block break-words text-[11px]" style={{ color: "var(--muted)" }}>{r.detail}</code>
                            </details>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {legacyError && (
                  <details className="mt-2.5 rounded-lg border px-3 py-2 text-xs" style={{ borderColor: "var(--border)" }}>
                    <summary className="cursor-pointer font-semibold">Why did it fail?</summary>
                    <code className="mt-2 block break-words text-[11px]" style={{ color: "var(--muted)" }}>{legacyError}</code>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {items.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE_SIZE)}
          className="mt-3 rounded-lg border px-3 py-1.5 text-xs font-semibold"
          style={{ borderColor: "var(--border)" }}
        >
          Show more ({items.length - shown} left)
        </button>
      )}
    </div>
  );
}
