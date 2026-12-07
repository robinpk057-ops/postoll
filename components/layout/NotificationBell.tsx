"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

type Item = {
  id: string;
  kind: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  action_url: string | null;
  action_label: string | null;
  read_at: string | null;
  created_at: string;
};

const DOT: Record<Item["severity"], string> = {
  info: "bg-sky-400",
  warning: "bg-amber-400",
  critical: "bg-rose-500",
};

function timeAgo(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications?limit=15", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { notifications?: Item[]; unread?: number };
      setItems(data.notifications ?? []);
      setUnread(data.unread ?? 0);
    } catch {
      // A failed refresh should never disturb the page.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function markRead(body: { ids?: string[]; all?: boolean }) {
    try {
      await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      // ignore; the next refresh will show the true state
    }
  }

  function openItem(item: Item) {
    if (!item.read_at) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n)));
      setUnread((n) => Math.max(0, n - 1));
      void markRead({ ids: [item.id] });
    }
    setOpen(false);
  }

  function markAll() {
    setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
    setUnread(0);
    void markRead({ all: true });
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        className="relative flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] transition hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
          <path d="M10 19a2 2 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="fixed inset-x-3 top-[84px] z-50 max-h-[70vh] overflow-hidden rounded-2xl border border-[var(--border)] bg-[#12121a] shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
            <p className="text-sm font-bold text-white">Notifications</p>
            <button
              type="button"
              onClick={markAll}
              disabled={unread === 0}
              className="text-xs font-semibold text-[#C4B5FD] disabled:opacity-40"
            >
              Mark all as read
            </button>
          </div>

          <div className="max-h-[52vh] overflow-y-auto">
            {!loaded ? (
              <p className="px-4 py-6 text-center text-xs text-zinc-400">Loading…</p>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-zinc-400">
                You&apos;re all caught up. Alerts about your accounts and posts will show here.
              </p>
            ) : (
              <ul>
                {items.map((n) => {
                  const inner = (
                    <div className="flex gap-3 px-4 py-3">
                      <span
                        className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${n.read_at ? "bg-zinc-600" : DOT[n.severity]}`}
                        aria-hidden
                      />
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm ${n.read_at ? "font-medium text-zinc-300" : "font-bold text-white"}`}>
                          {n.title}
                        </p>
                        {n.body && <p className="mt-0.5 text-xs leading-5 text-zinc-400">{n.body}</p>}
                        <p className="mt-1 text-[11px] text-zinc-500">
                          {timeAgo(n.created_at)}
                          {n.action_url && n.action_label ? (
                            <span className="ml-2 font-semibold text-[#C4B5FD]">{n.action_label} →</span>
                          ) : null}
                        </p>
                      </div>
                    </div>
                  );
                  return (
                    <li key={n.id} className="border-b border-[var(--border)] last:border-b-0 hover:bg-white/[0.03]">
                      {n.action_url ? (
                        <Link href={n.action_url} onClick={() => openItem(n)} className="block">
                          {inner}
                        </Link>
                      ) : (
                        <button type="button" onClick={() => openItem(n)} className="block w-full text-left">
                          {inner}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-[var(--border)] px-4 py-2.5 text-right">
            <Link
              href="/settings#notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-[#C4B5FD]"
            >
              Notification settings
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
