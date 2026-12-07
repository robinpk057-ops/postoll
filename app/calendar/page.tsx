"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AppShell from "../AppShell";
import ScheduleModal from "./ScheduleModal";

type CalendarPost = {
  id: string;
  platform: string | null;
  scheduled_date: string;
  scheduled_time: string;
  timezone: string | null;
  media_url: string;
  thumbnail_url?: string | null;
  caption: string | null;
  status: string;
  account_id: string | null;
  account_name?: string | null;
  published_at?: string | null;
  error_message?: string | null;
  created_at?: string;
};

type SocialAccount = {
  id: string;
  platform: string;
  account_name: string | null;
  account_id?: string | null;
  connected?: boolean | null;
};

type DayGroup = {
  dateKey: string;
  posts: CalendarPost[];
  postedCount: number;
  scheduledCount: number;
  failedCount: number;
};

const EXCLUDED_PLATFORMS = new Set(["x", "twitter"]);

function isAllowedAccount(acc: SocialAccount) {
  const p = (acc.platform || "").trim().toLowerCase();
  if (!p || EXCLUDED_PLATFORMS.has(p)) return false;
  return acc.connected !== false;
}

function isVideoMedia(url: string) {
  return /\.(mp4|mov|webm|m4v|ogg)(\?|$)/i.test(url || "");
}

function toDateKey(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getCurrentTimeHHMMInTz(timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const h = parts.find((p) => p.type === "hour")?.value || "09";
    const m = parts.find((p) => p.type === "minute")?.value || "00";
    return `${h === "24" ? "00" : h}:${m}`;
  } catch {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(
      now.getMinutes()
    ).padStart(2, "0")}`;
  }
}

function buildDays(count: number) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

function isPostedStatus(status: string) {
  const s = (status || "").toLowerCase();
  return (
    s === "published" || s === "posted" || s === "completed" || s === "success"
  );
}

function isScheduledStatus(status: string) {
  const s = (status || "").toLowerCase();
  return s === "scheduled" || s === "queued";
}

function isFailedStatus(status: string) {
  const s = (status || "").toLowerCase();
  return s === "failed" || s === "error";
}

function MediaThumbnail({
  src,
  thumbnailUrl,
  sizeClass = "h-12 w-12",
}: {
  src: string;
  thumbnailUrl?: string | null;
  sizeClass?: string;
}) {
  const previewSrc = thumbnailUrl || src;
  const isVideo = !thumbnailUrl && isVideoMedia(src);

  if (!previewSrc) {
    return (
      <div
        className={`${sizeClass} flex shrink-0 items-center justify-center rounded-xl bg-zinc-800 text-[10px] text-zinc-400`}
      >
        Media
      </div>
    );
  }

  if (isVideo) {
    return (
      <video
        src={`${src}#t=0.5`}
        preload="metadata"
        muted
        playsInline
        className={`${sizeClass} shrink-0 rounded-xl bg-zinc-900 object-cover`}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={previewSrc}
      alt=""
      className={`${sizeClass} shrink-0 rounded-xl bg-zinc-900 object-cover`}
    />
  );
}

function StatusBadge({ status }: { status: string }) {
  const isPosted = isPostedStatus(status);
  const isFailed = isFailedStatus(status);

  let style = {
    bg: "rgba(124, 92, 255, 0.16)",
    border: "rgba(167, 139, 250, 0.35)",
    text: "#c4b5fd",
  };

  if (isPosted) {
    style = {
      bg: "rgba(16, 185, 129, 0.16)",
      border: "rgba(52, 211, 153, 0.35)",
      text: "#6ee7b7",
    };
  } else if (isFailed) {
    style = {
      bg: "rgba(239, 68, 68, 0.16)",
      border: "rgba(248, 113, 113, 0.35)",
      text: "#fca5a5",
    };
  }

  return (
    <span
      className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold capitalize"
      style={{
        backgroundColor: style.bg,
        borderColor: style.border,
        color: style.text,
      }}
    >
      {status}
    </span>
  );
}

export default function CalendarPage() {
  const days = useMemo(() => buildDays(30), []);
  const todayKey = useMemo(() => toDateKey(new Date()), []);

  const [posts, setPosts] = useState<CalendarPost[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [collapsedByDate, setCollapsedByDate] = useState<
    Record<string, boolean>
  >({});

  const [historyOpen, setHistoryOpen] = useState(true);
  const [historyFilter, setHistoryFilter] = useState<
    "all" | "posted" | "scheduled" | "failed"
  >("all");
  const [selectedMonth, setSelectedMonth] = useState<string>("all");
  const [expandedDayKeys, setExpandedDayKeys] = useState<Record<string, boolean>>(
    {}
  );
  const [visibleDayCount, setVisibleDayCount] = useState<number>(10);

  const [modal, setModal] = useState<{
    date: string;
    post: CalendarPost | null;
    initialTime: string;
  } | null>(null);

  const timezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  function toggleDateCollapse(dateKey: string) {
    setCollapsedByDate((prev) => ({
      ...prev,
      [dateKey]: !prev[dateKey],
    }));
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [postsRes, accRes] = await Promise.all([
        fetch("/api/calendar/posts"),
        fetch("/api/accounts"),
      ]);
      const postsJson = await postsRes.json().catch(() => ({}));
      const accJson = await accRes.json().catch(() => ({}));

      if (!postsRes.ok) {
        throw new Error(postsJson.error || "Failed to load posts");
      }

      const loadedPosts: CalendarPost[] = postsJson.posts || [];
      setPosts(loadedPosts);

      const firstDate = loadedPosts[0]?.scheduled_date;
      if (firstDate) {
        setExpandedDayKeys((prev) =>
          Object.keys(prev).length === 0 ? { [firstDate]: true } : prev
        );
      }

      const rawList =
        accJson.accounts ?? accJson.data ?? (Array.isArray(accJson) ? accJson : []);
      const filtered = (Array.isArray(rawList) ? rawList : []).filter(
        isAllowedAccount
      );

      setAccounts(filtered);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openModalForDate(dateKey: string) {
    setError("");
    setModal({
      date: dateKey,
      post: null,
      initialTime:
        dateKey === todayKey ? getCurrentTimeHHMMInTz(timezone) : "09:00",
    });
  }

  function openRescheduleModal(post: CalendarPost) {
    if (isPostedStatus(post.status)) {
      setError("Published posts are locked and cannot be rescheduled.");
      return;
    }
    setError("");
    setModal({
      date: post.scheduled_date || todayKey,
      post,
      initialTime: (post.scheduled_time || "09:00").slice(0, 5),
    });
  }

  async function handleDeletePost(post: CalendarPost) {
    if (isPostedStatus(post.status)) {
      setError("Published posts are locked and cannot be deleted.");
      return;
    }

    setDeletingId(post.id);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `/api/calendar/posts?id=${encodeURIComponent(post.id)}`,
        { method: "DELETE" }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Failed to delete post");
      }
      setNotice(
        `Deleted ${post.account_name || post.platform || "post"} (${(post.scheduled_time || "").slice(0, 5)}).`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  }

  const calendarDayKeys = useMemo(
    () => new Set(days.map((d) => toDateKey(d))),
    [days]
  );

  function postsForDay(dateKey: string) {
    return posts
      .filter((p) => p.scheduled_date === dateKey)
      .sort((a, b) =>
        (a.scheduled_time || "").localeCompare(b.scheduled_time || "")
      );
  }

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    for (const p of posts) {
      if (p.scheduled_date && p.scheduled_date.length >= 7) {
        months.add(p.scheduled_date.slice(0, 7));
      }
    }
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [posts]);

  const dayGroups = useMemo<DayGroup[]>(() => {
    const filteredPosts = posts.filter((p) => {
      if (
        selectedMonth !== "all" &&
        !(p.scheduled_date || "").startsWith(selectedMonth)
      ) {
        return false;
      }
      if (historyFilter === "posted") return isPostedStatus(p.status);
      if (historyFilter === "scheduled") return isScheduledStatus(p.status);
      if (historyFilter === "failed") return isFailedStatus(p.status);
      return true;
    });

    const groupedMap = new Map<string, CalendarPost[]>();
    for (const p of filteredPosts) {
      const key = p.scheduled_date || "unknown";
      const existing = groupedMap.get(key) || [];
      existing.push(p);
      groupedMap.set(key, existing);
    }

    return Array.from(groupedMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([dateKey, dayItems]) => {
        const sortedItems = [...dayItems].sort((a, b) =>
          (b.scheduled_time || "").localeCompare(a.scheduled_time || "")
        );
        return {
          dateKey,
          posts: sortedItems,
          postedCount: sortedItems.filter((x) => isPostedStatus(x.status)).length,
          scheduledCount: sortedItems.filter((x) => isScheduledStatus(x.status))
            .length,
          failedCount: sortedItems.filter((x) => isFailedStatus(x.status)).length,
        };
      });
  }, [posts, selectedMonth, historyFilter]);

  const paginatedDayGroups = useMemo(
    () => dayGroups.slice(0, visibleDayCount),
    [dayGroups, visibleDayCount]
  );

  const queueCounts = useMemo(() => {
    let posted = 0;
    let scheduled = 0;
    let failed = 0;
    for (const p of posts) {
      if (isPostedStatus(p.status)) posted += 1;
      else if (isScheduledStatus(p.status)) scheduled += 1;
      else if (isFailedStatus(p.status)) failed += 1;
    }
    return { posted, scheduled, failed, total: posts.length };
  }, [posts]);

  function toggleDayAccordion(dateKey: string) {
    setExpandedDayKeys((prev) => ({
      ...prev,
      [dateKey]: !prev[dateKey],
    }));
  }

  return (
    <AppShell>
      <div className="mx-auto w-full w-full px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {/* COLORFUL CALENDAR STUDIO HEADER */}
        <div
          className="rounded-3xl border p-6 sm:p-8"
          style={{
            background:
              "linear-gradient(135deg, rgba(251,191,36,0.14) 0%, var(--card) 52%, rgba(124,92,255,0.18) 100%)",
            borderColor: "var(--border)",
          }}
        >
          <p className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
            ◫ Postoll Publishing Queue
          </p>
          <h1 className="mt-1.5 text-3xl font-black tracking-tight sm:text-4xl">
            Calendar
          </h1>
          <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
            Rolling 30-day schedule · multiple contents allowed per account ·
            one-time per post · 24-hour ({timezone})
          </p>

          <div className="mt-4 flex flex-wrap gap-2.5 text-xs font-bold">
            <span className="rounded-full border border-[#7C5CFF]/35 bg-[#7C5CFF]/15 px-3.5 py-1 text-[#C4B5FD]">
              {queueCounts.total} Total Queue Items
            </span>
            <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-3.5 py-1 text-sky-300">
              {queueCounts.scheduled} Scheduled
            </span>
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-1 text-emerald-300">
              {queueCounts.posted} Posted
            </span>
            {queueCounts.failed > 0 && (
              <span className="rounded-full border border-rose-500/35 bg-rose-500/15 px-3.5 py-1 text-rose-300">
                {queueCounts.failed} Failed
              </span>
            )}
          </div>
        </div>

        {notice && (
          <div
            className="mt-5 rounded-2xl border px-4 py-3 text-sm"
            style={{
              backgroundColor: "rgba(16, 185, 129, 0.12)",
              borderColor: "rgba(52, 211, 153, 0.35)",
              color: "#6ee7b7",
            }}
          >
            {notice}
          </div>
        )}

        {error && !modal && (
          <p className="mt-5 text-sm text-red-400">{error}</p>
        )}

        {accounts.length === 0 && !loading && (
          <div
            className="mt-6 rounded-2xl border p-5"
            style={{ background: "var(--card)", borderColor: "var(--border)" }}
          >
            <p className="text-sm font-medium">No eligible social accounts connected.</p>
            <Link
              href="/accounts"
              className="mt-2 inline-block text-sm font-bold text-[#C4B5FD] hover:underline"
            >
              Connect an account →
            </Link>
          </div>
        )}

        {loading ? (
          <p className="mt-10 text-sm" style={{ color: "var(--muted)" }}>
            Loading…
          </p>
        ) : (
          <>
            <div className="mt-8 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {days.map((d) => {
                const key = toDateKey(d);
                const isToday = key === todayKey;
                const dayPosts = postsForDay(key);
                const isCollapsed = Boolean(collapsedByDate[key]);
                const label = d.toLocaleDateString(undefined, {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                });

                return (
                  <div
                    key={key}
                    className="flex flex-col rounded-2xl border p-4 transition hover:-translate-y-0.5"
                    style={{
                      background: "var(--card)",
                      borderColor: isToday
                        ? "rgba(124,92,255,0.65)"
                        : "var(--border)",
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-lg font-bold">{label}</p>
                          {isToday && (
                            <span className="rounded-full bg-[#7C5CFF]/20 px-2 py-0.5 text-[10px] font-bold text-[#C4B5FD]">
                              Today
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          {dayPosts.length}{" "}
                          {dayPosts.length === 1 ? "item" : "items"}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleDateCollapse(key)}
                          className="h-7 w-7 rounded-lg border border-zinc-700 bg-zinc-900 text-center text-sm font-semibold leading-none text-zinc-200 hover:border-zinc-500"
                          title={isCollapsed ? "Expand day" : "Minimize day"}
                          aria-label={
                            isCollapsed ? `Expand ${label}` : `Minimize ${label}`
                          }
                        >
                          {isCollapsed ? "+" : "−"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openModalForDate(key)}
                          className="rounded-lg bg-[#7C5CFF] px-2.5 py-1 text-xs font-bold text-white transition hover:bg-[#6A48F5]"
                        >
                          + Add
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <div className="mt-3 space-y-2.5">
                        {dayPosts.length === 0 && (
                          <p
                            className="text-xs"
                            style={{ color: "var(--muted)" }}
                          >
                            No posts
                          </p>
                        )}
                        {dayPosts.map((p) => {
                          const isPublished = isPostedStatus(p.status);
                          return (
                            <div
                              key={p.id}
                              className="rounded-xl border p-2.5"
                              style={{
                                borderColor: "var(--border)",
                                backgroundColor: "rgba(255,255,255,0.02)",
                              }}
                            >
                              <div className="flex items-center gap-2.5">
                                <MediaThumbnail
                                  src={p.media_url}
                                  thumbnailUrl={p.thumbnail_url}
                                  sizeClass="h-11 w-11"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-semibold">
                                    {(p.scheduled_time || "").slice(0, 5)}
                                    {p.platform ? ` · ${p.platform}` : ""}
                                  </p>
                                  <p className="truncate text-[11px] text-zinc-400">
                                    {p.account_name || "Connected account"}
                                  </p>
                                  <div className="mt-1">
                                    <StatusBadge status={p.status} />
                                  </div>
                                </div>
                              </div>

                              {isPublished ? (
                                <p className="mt-2 border-t border-zinc-800/70 pt-1.5 text-[11px] text-emerald-300/90">
                                  Published · locked
                                </p>
                              ) : (
                                <div className="mt-2 flex items-center justify-end gap-2 border-t border-zinc-800/70 pt-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openRescheduleModal(p)}
                                    className="rounded px-2 py-0.5 text-[11px] font-semibold text-violet-300 hover:bg-violet-950/60"
                                  >
                                    Reschedule
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingId === p.id}
                                    onClick={() => handleDeletePost(p)}
                                    className="rounded px-2 py-0.5 text-[11px] font-semibold text-red-300 hover:bg-red-950/60 disabled:opacity-40"
                                  >
                                    {deletingId === p.id
                                      ? "Deleting…"
                                      : "Delete"}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Collapsible & Day-Grouped Scheduled / Posted History */}
            <section
              className="mt-12 rounded-2xl border p-5 sm:p-6"
              style={{
                backgroundColor: "var(--card)",
                borderColor: "var(--border)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">
                    Scheduled &amp; Posted Content History
                  </h2>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--muted)" }}>
                    Grouped per day · {dayGroups.length} day
                    {dayGroups.length === 1 ? "" : "s"} · {posts.length} total
                    item{posts.length === 1 ? "" : "s"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setHistoryOpen((prev) => !prev)}
                  className="rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition"
                  style={{
                    backgroundColor: "#1d1d26",
                    borderColor: "#343442",
                    color: "#e4e4e7",
                  }}
                >
                  {historyOpen ? "Collapse card" : "Open history"}
                </button>
              </div>

              {historyOpen && (
                <>
                  <div className="mt-4 flex flex-col gap-3 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          ["all", "All"],
                          ["posted", "Posted"],
                          ["scheduled", "Scheduled"],
                          ["failed", "Failed"],
                        ] as const
                      ).map(([key, label]) => {
                        const active = historyFilter === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              setHistoryFilter(key);
                              setVisibleDayCount(10);
                            }}
                            className="rounded-lg border px-3 py-1.5 text-xs font-semibold transition"
                            style={{
                              backgroundColor: active ? "#7C5CFF" : "#1b1b24",
                              borderColor: active ? "#8b5cf6" : "#2f2f3d",
                              color: active ? "#ffffff" : "#d4d4d8",
                            }}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="history-month-select"
                        className="text-xs text-zinc-400"
                      >
                        Month:
                      </label>
                      <select
                        id="history-month-select"
                        value={selectedMonth}
                        onChange={(e) => {
                          setSelectedMonth(e.target.value);
                          setVisibleDayCount(10);
                        }}
                        className="rounded-lg border px-2.5 py-1.5 text-xs text-white"
                        style={{
                          backgroundColor: "#0e0e13",
                          borderColor: "#2f2f3d",
                        }}
                      >
                        <option value="all">All months</option>
                        {availableMonths.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {paginatedDayGroups.length === 0 ? (
                    <p
                      className="mt-6 text-sm"
                      style={{ color: "var(--muted)" }}
                    >
                      No posts found for this filter.
                    </p>
                  ) : (
                    <div className="mt-5 space-y-3">
                      {paginatedDayGroups.map((group) => {
                        const isExpanded = Boolean(expandedDayKeys[group.dateKey]);
                        const outsideRolling30 = !calendarDayKeys.has(
                          group.dateKey
                        );

                        return (
                          <div
                            key={group.dateKey}
                            className="rounded-xl border"
                            style={{
                              backgroundColor: "#0e0e13",
                              borderColor: isExpanded ? "#7C5CFF" : "#262632",
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => toggleDayAccordion(group.dateKey)}
                              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                            >
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="font-mono text-xs text-violet-300">
                                  {isExpanded ? "▼" : "▶"}
                                </span>
                                <span className="text-sm font-semibold text-white">
                                  {group.dateKey}
                                </span>
                                <span className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300">
                                  {group.posts.length}{" "}
                                  {group.posts.length === 1 ? "post" : "posts"}
                                </span>
                                {group.postedCount > 0 && (
                                  <span className="rounded bg-emerald-950/80 px-2 py-0.5 text-[11px] text-emerald-300">
                                    {group.postedCount} posted
                                  </span>
                                )}
                                {group.scheduledCount > 0 && (
                                  <span className="rounded bg-violet-950/80 px-2 py-0.5 text-[11px] text-violet-300">
                                    {group.scheduledCount} scheduled
                                  </span>
                                )}
                                {group.failedCount > 0 && (
                                  <span className="rounded bg-red-950/80 px-2 py-0.5 text-[11px] text-red-300">
                                    {group.failedCount} failed
                                  </span>
                                )}
                                {outsideRolling30 && (
                                  <span className="rounded bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-400">
                                    Outside 30d grid
                                  </span>
                                )}
                              </div>

                              <span className="text-xs text-zinc-400">
                                {isExpanded ? "Hide details" : "Show details"}
                              </span>
                            </button>

                            {isExpanded && (
                              <div className="space-y-2.5 border-t border-zinc-800/80 px-4 py-3">
                                {group.posts.map((item) => {
                                  const isPublished = isPostedStatus(item.status);
                                  return (
                                    <div
                                      key={item.id}
                                      className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                                      style={{
                                        backgroundColor: "#14141c",
                                        borderColor: "#252531",
                                      }}
                                    >
                                      <div className="flex min-w-0 items-center gap-3">
                                        <MediaThumbnail
                                          src={item.media_url}
                                          thumbnailUrl={item.thumbnail_url}
                                          sizeClass="h-12 w-12"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <p className="truncate text-sm font-medium text-white">
                                            {item.caption || "(No caption)"}
                                          </p>
                                          <p className="mt-0.5 text-xs text-zinc-400">
                                            <span className="font-medium text-zinc-200">
                                              {item.account_name ||
                                                item.platform}
                                            </span>
                                            {item.platform
                                              ? ` (${item.platform})`
                                              : ""}{" "}
                                            · Time:{" "}
                                            <span className="text-zinc-200">
                                              {(
                                                item.scheduled_time || ""
                                              ).slice(0, 5)}
                                            </span>
                                            {item.timezone
                                              ? ` ${item.timezone}`
                                              : ""}
                                          </p>
                                          {item.error_message && (
                                            <p className="mt-0.5 text-[11px] text-red-300">
                                              Reason: {item.error_message}
                                            </p>
                                          )}
                                          {item.published_at && (
                                            <p className="mt-0.5 text-[11px] text-emerald-400">
                                              Published:{" "}
                                              {new Date(
                                                item.published_at
                                              ).toLocaleString()}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                                        <StatusBadge status={item.status} />
                                        {isPublished ? (
                                          <span className="rounded-lg border border-emerald-500/25 bg-emerald-950/30 px-2.5 py-1 text-xs text-emerald-300">
                                            Locked (published)
                                          </span>
                                        ) : (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openRescheduleModal(item)
                                              }
                                              className="rounded-lg border border-violet-500/30 bg-violet-950/40 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-900/50"
                                            >
                                              Reschedule
                                            </button>
                                            <button
                                              type="button"
                                              disabled={deletingId === item.id}
                                              onClick={() =>
                                                handleDeletePost(item)
                                              }
                                              className="rounded-lg border border-red-500/30 bg-red-950/40 px-2.5 py-1 text-xs font-medium text-red-200 hover:bg-red-900/50 disabled:opacity-40"
                                            >
                                              {deletingId === item.id
                                                ? "Deleting…"
                                                : "Delete"}
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {dayGroups.length > visibleDayCount && (
                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleDayCount((prev) => prev + 10)
                            }
                            className="rounded-lg border px-4 py-2 text-xs font-medium text-zinc-200 transition hover:border-violet-400"
                            style={{
                              backgroundColor: "#1b1b24",
                              borderColor: "#323242",
                            }}
                          >
                            Show more days ({dayGroups.length - visibleDayCount}{" "}
                            remaining)
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>

      {modal && (
        <ScheduleModal
          key={`${modal.date}-${modal.post?.id ?? "new"}`}
          date={modal.date}
          post={modal.post}
          initialTime={modal.initialTime}
          todayKey={todayKey}
          timezone={timezone}
          accounts={accounts}
          existingPosts={posts}
          onClose={() => setModal(null)}
          onChanged={() => {
            void load();
          }}
          onSaved={(message) => {
            setError("");
            setNotice(message);
          }}
        />
      )}
    </AppShell>
  );
}

