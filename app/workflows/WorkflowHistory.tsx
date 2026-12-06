"use client";

import Link from "next/link";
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
  code?: string | null;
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

const PAGE_SIZE = 12;
const RECONNECT_CODES = new Set(["login_expired", "account_not_linked", "account_disconnected", "permission_denied"]);

const PLATFORM_DOT: Record<string, string> = {
  instagram: "bg-pink-500",
  facebook: "bg-blue-500",
  youtube: "bg-red-500",
  tiktok: "bg-cyan-400",
  linkedin: "bg-sky-600",
};

function dayLabel(d: Date, now = new Date()) {
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff === -1) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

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

type Filter = "all" | "published" | "attention" | "upcoming";

export default function WorkflowHistory(props: {
  items: HistoryItem[];
  runs: HistoryRun[];
  createdAt: string;
  active: boolean;
}) {
  const { items, runs, createdAt, active } = props;
  const [shown, setShown] = useState(PAGE_SIZE);
  const [filter, setFilter] = useState<Filter>("all");

  const runByContent = useMemo(() => {
    const m = new Map<string, HistoryRun>();
    for (const r of runs) if (r.content_id && !m.has(r.content_id)) m.set(r.content_id, r); // runs are newest-first
    return m;
  }, [runs]);

  const rows = useMemo(
    () =>
      items.map((item) => {
        const run = runByContent.get(item.id);
        const o = overall(item, run);
        const group: Filter = o.tone === "ok" || o.tone === "warn" ? "published" : o.tone === "bad" ? "attention" : "upcoming";
        const when = new Date(item.published_at || item.scheduled_at || item.created_at);
        return { item, run, o, group, when };
      }),
    [items, runByContent]
  );

  const counts = useMemo(() => {
    const c = { all: rows.length, published: 0, attention: 0, upcoming: 0 };
    for (const r of rows) c[r.group as "published" | "attention" | "upcoming"]++;
    return c;
  }, [rows]);

  const filtered = filter === "all" ? rows : rows.filter((r) => r.group === filter);
  const visible = filtered.slice(0, shown);

  const groups: { label: string; rows: typeof rows }[] = [];
  for (const r of visible) {
    const label = dayLabel(r.when);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.rows.push(r);
    else groups.push({ label, rows: [r] });
  }

  const tabs: { key: Filter; label: string; n: number }[] = [
    { key: "all", label: "All", n: counts.all },
    { key: "published", label: "Published", n: counts.published },
    { key: "attention", label: "Needs attention", n: counts.attention },
    { key: "upcoming", label: "Upcoming", n: counts.upcoming },
  ];

  const tiles = [
    { k: "Published", v: counts.published, tone: "text-emerald-300" },
    { k: "Needs attention", v: counts.attention, tone: counts.attention ? "text-rose-300" : "" },
    { k: "Upcoming", v: counts.upcoming, tone: "text-sky-300" },
    { k: active ? "Running for" : "Created", v: `${formatDuration(createdAt)}${active ? "" : " ago"}`, tone: "" },
  ];

  return (
    <section className="min-w-0">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {tiles.map((c) => (
          <div key={c.k} className="min-w-0 rounded-2xl border px-3.5 py-3" style={{ borderColor: "var(--border)" }}>
            <p className="truncate text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--muted)" }}>{c.k}</p>
            <p className={`mt-1 truncate text-xl font-bold sm:text-2xl ${c.tone}`}>{c.v}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px]" style={{ color: "var(--muted)" }}>
        Created {new Date(createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
      </p>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold">Post history</h3>
      </div>

      <div className="-mx-1 mt-2.5 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Filter posts">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={filter === t.key}
            onClick={() => { setFilter(t.key); setShown(PAGE_SIZE); }}
            className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              filter === t.key ? "bg-violet-500/20 text-violet-200 border-violet-400/50" : "hover:bg-white/5"
            }`}
            style={filter === t.key ? undefined : { borderColor: "var(--border)" }}
          >
            {t.label} <span className="ml-1 opacity-70">{t.n}</span>
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed px-4 py-8 text-center text-sm" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
          {items.length === 0 ? "No posts for this workflow yet. Your first post will appear here." : "Nothing in this view."}
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          {groups.map((g) => (
            <div key={g.label}>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted)" }}>{g.label}</p>
              <ul className="space-y-3">
                {g.rows.map(({ item, run, o, when }) => {
                  const results = run?.platform_results ?? [];
                  const problems = results.filter((r) => r.status !== "posted");
                  const legacyError = results.length === 0 && o.tone === "bad" ? run?.error_message : null;
                  const needsReconnect = problems.some((r) => r.code && RECONNECT_CODES.has(r.code));
                  const video = isVideoUrl(item.image_url);
                  return (
                    <li
                      key={item.id}
                      className={`overflow-hidden rounded-2xl border ${o.tone === "bad" ? "border-l-4 border-l-rose-500/70" : ""}`}
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="flex gap-3 p-3 sm:gap-4 sm:p-4">
                        <div className="relative aspect-[3/4] w-24 shrink-0 overflow-hidden rounded-xl bg-white/5 sm:w-32 lg:w-40">
                          {item.image_url &&
                            (video ? (
                              <>
                                <video src={`${item.image_url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                                <span className="absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">▶ Video</span>
                              </>
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={item.image_url} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                            ))}
                        </div>

                        <div className="flex min-w-0 flex-1 flex-col">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${TONE[o.tone]}`}>{o.label}</span>
                            <time
                              dateTime={when.toISOString()}
                              title={when.toLocaleString()}
                              className="text-[11px]"
                              style={{ color: "var(--muted)" }}
                            >
                              {item.published_at ? "Posted" : "Scheduled"} {when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </time>
                          </div>

                          <p className="mt-2 line-clamp-3 break-words text-sm font-medium leading-snug sm:line-clamp-4 sm:text-[15px]">{textOf(item)}</p>

                          {results.length > 0 && (
                            <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
                              {results.map((r, i) => (
                                <span
                                  key={`${r.platform}-${i}`}
                                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                                    r.status === "posted" ? TONE.ok : r.status === "skipped" ? TONE.warn : TONE.bad
                                  }`}
                                >
                                  <span className={`h-1.5 w-1.5 rounded-full ${PLATFORM_DOT[(r.platform || "").toLowerCase()] ?? "bg-white/60"}`} />
                                  {platformName(r.platform)}
                                  <span aria-hidden>{r.status === "posted" ? "✓" : r.status === "skipped" ? "–" : "✕"}</span>
                                  <span className="sr-only">{r.status}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {problems.length > 0 && (
                        <div className="border-t bg-rose-500/5 px-3 py-3 sm:px-4" style={{ borderColor: "var(--border)" }}>
                          {problems.map((r, i) => (
                            <div key={`${r.platform}-p-${i}`} className={i > 0 ? "mt-3 border-t pt-3" : ""} style={i > 0 ? { borderColor: "var(--border)" } : undefined}>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold">{platformName(r.platform)}</span>
                                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${r.category === "system" ? TONE.info : TONE.warn}`}>
                                  {r.category === "system" ? "Our side. No action needed" : "Needs your action"}
                                </span>
                              </div>
                              {r.message && <p className="mt-1 break-words text-xs">{r.message}</p>}
                              {r.action && (
                                <p className="mt-1 break-words text-xs" style={{ color: "var(--muted)" }}>
                                  <span className="font-semibold">{r.category === "system" ? "What happens next: " : "What to do: "}</span>
                                  {r.action}
                                </p>
                              )}
                              {r.detail && (
                                <details className="mt-1.5">
                                  <summary className="cursor-pointer text-[11px]" style={{ color: "var(--muted)" }}>Technical details</summary>
                                  <code className="mt-1 block break-all text-[11px]" style={{ color: "var(--muted)" }}>{r.detail}</code>
                                </details>
                              )}
                            </div>
                          ))}
                          {needsReconnect && (
                            <Link href="/accounts" className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-violet-500 px-3.5 text-xs font-semibold text-white hover:bg-violet-400">
                              Go to Accounts
                            </Link>
                          )}
                        </div>
                      )}

                      {legacyError && (
                        <details className="border-t px-3 py-2.5 text-xs sm:px-4" style={{ borderColor: "var(--border)" }}>
                          <summary className="cursor-pointer font-semibold">Why did it fail?</summary>
                          <code className="mt-2 block break-all text-[11px]" style={{ color: "var(--muted)" }}>{legacyError}</code>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      {filtered.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE_SIZE)}
          className="mt-4 min-h-10 w-full rounded-xl border px-4 text-sm font-semibold hover:bg-white/5 sm:w-auto"
          style={{ borderColor: "var(--border)" }}
        >
          Show more ({filtered.length - shown} left)
        </button>
      )}
    </section>
  );
}
