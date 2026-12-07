"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  addMinutesHHMM,
  buildFinalCaption,
  checkTarget,
  formatBytes,
  mediaKindFromName,
  mediaKindFromUrl,
  normalizeHashtags,
  ruleFor,
  type MediaKind,
} from "@/lib/calendar/scheduleRules";

export type ModalAccount = {
  id: string;
  platform: string;
  account_name: string | null;
};

export type ModalPost = {
  id: string;
  platform: string | null;
  account_id: string | null;
  account_name?: string | null;
  scheduled_date: string;
  scheduled_time: string;
  media_url: string;
  caption: string | null;
  status: string;
};

type Props = {
  date: string;
  post: ModalPost | null;
  initialTime: string;
  todayKey: string;
  timezone: string;
  accounts: ModalAccount[];
  existingPosts: ModalPost[];
  onClose: () => void;
  onChanged: () => void;
  onSaved: (notice: string) => void;
};

type Custom = { file: File | null; caption: string; hashtags: string };

const PLATFORM_DOT: Record<string, string> = {
  instagram: "bg-pink-500",
  facebook: "bg-blue-500",
  youtube: "bg-red-500",
  tiktok: "bg-cyan-400",
  linkedin: "bg-sky-500",
};

function currentHHMM(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const h = parts.find((p) => p.type === "hour")?.value || "00";
    const m = parts.find((p) => p.type === "minute")?.value || "00";
    return `${h === "24" ? "00" : h}:${m}`;
  } catch {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

const EMPTY_CUSTOM: Custom = { file: null, caption: "", hashtags: "" };

function TimePicker24({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [h, m] = (value || "09:00").split(":");
  const hour = Number(h) || 0;
  const minute = Number(m) || 0;
  const set = (h2: number, m2: number) =>
    onChange(`${String(h2).padStart(2, "0")}:${String(m2).padStart(2, "0")}`);
  const cls =
    "rounded-lg border px-3 py-2 text-sm text-white bg-[#0b0b0f] border-[#2e2e38]";
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Hour"
        value={hour}
        onChange={(e) => set(Number(e.target.value), minute)}
        className={cls}
      >
        {Array.from({ length: 24 }, (_, i) => (
          <option key={i} value={i}>
            {String(i).padStart(2, "0")}
          </option>
        ))}
      </select>
      <span>:</span>
      <select
        aria-label="Minute"
        value={minute}
        onChange={(e) => set(hour, Number(e.target.value))}
        className={cls}
      >
        {Array.from({ length: 60 }, (_, i) => (
          <option key={i} value={i}>
            {String(i).padStart(2, "0")}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function ScheduleModal({
  date,
  post,
  initialTime,
  todayKey,
  timezone,
  accounts,
  existingPosts,
  onClose,
  onChanged,
  onSaved,
}: Props) {
  const supabase = useMemo(() => createClient(), []);
  const editing = Boolean(post);

  const [time, setTime] = useState(initialTime);
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState(post?.caption || "");
  const [hashtags, setHashtags] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [custom, setCustom] = useState<Record<string, Custom>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const lock = useRef(false);
  const uploaded = useRef(new Map<File, string>());
  const fileInput = useRef<HTMLInputElement | null>(null);
  const accountInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const reusedUrl = post?.media_url || null;

  const [nowHHMM, setNowHHMM] = useState(() => currentHHMM(timezone));
  useEffect(() => {
    const t = setInterval(() => setNowHHMM(currentHHMM(timezone)), 30_000);
    return () => clearInterval(t);
  }, [timezone]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !lock.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isPastToday = date === todayKey && time < nowHHMM;

  const defaultTags = useMemo(() => normalizeHashtags(hashtags), [hashtags]);

  const targets: ModalAccount[] = useMemo(() => {
    if (editing && post) {
      return [
        {
          id: post.account_id || post.id,
          platform: post.platform || "",
          account_name: post.account_name || post.platform || "Account",
        },
      ];
    }
    return accounts.filter((a) => selected.includes(a.id) && !done.includes(a.id));
  }, [editing, post, accounts, selected, done]);

  /** What each target would publish, plus any problems found. */
  const plan = useMemo(() => {
    return targets.map((acc) => {
      const c = custom[acc.id] ?? EMPTY_CUSTOM;
      const chosenFile = c.file ?? file;
      const kind: MediaKind = chosenFile
        ? mediaKindFromName(chosenFile.name, chosenFile.type)
        : mediaKindFromUrl(reusedUrl);
      const hasMedia = Boolean(chosenFile || reusedUrl);
      const tags = c.hashtags.trim() ? normalizeHashtags(c.hashtags) : defaultTags;
      const baseCaption = c.caption.trim() ? c.caption : caption;
      const finalCaption = editing
        ? caption.trim()
        : buildFinalCaption(baseCaption, tags);
      const check = checkTarget({
        platform: acc.platform,
        mediaKind: hasMedia ? kind : "unknown",
        sizeBytes: chosenFile ? chosenFile.size : null,
        caption: finalCaption,
        hashtagCount: tags.length,
      });
      const errors = [...check.errors];
      if (!hasMedia) errors.push("Add a file for this account.");
      const warnings = [...check.warnings];
      const clash = existingPosts.some(
        (p) =>
          p.id !== post?.id &&
          p.account_id === acc.id &&
          p.scheduled_date === date &&
          (p.scheduled_time || "").slice(0, 5) === time &&
          p.status.toLowerCase() !== "failed"
      );
      if (clash) warnings.push("This account already has a post at this time.");
      return { acc, chosenFile, finalCaption, errors, warnings };
    });
  }, [targets, custom, file, reusedUrl, defaultTags, caption, editing, existingPosts, post, date, time]);

  const blocking = plan.some((p) => p.errors.length > 0);
  const canSubmit = !saving && plan.length > 0 && !blocking;
  const accountsReady = accounts.filter((a) => !done.includes(a.id));
  const allSelected =
    accountsReady.length > 0 && accountsReady.every((a) => selected.includes(a.id));

  function pickDefault(f: File | null) {
    setFile(f);
    setError("");
  }

  function setCustomFor(id: string, patch: Partial<Custom>) {
    setCustom((prev) => ({ ...prev, [id]: { ...(prev[id] ?? EMPTY_CUSTOM), ...patch } }));
  }

  function hasCustom(id: string) {
    const c = custom[id];
    return Boolean(c && (c.file || c.caption.trim() || c.hashtags.trim()));
  }

  async function uploadOnce(userId: string, f: File, suffix: string) {
    const cached = uploaded.current.get(f);
    if (cached) return cached;
    const ext = f.name.split(".").pop() || "bin";
    const path = `${userId}/calendar/${date}/${Date.now()}-${suffix}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from("postoll-media")
      .upload(path, f, { upsert: false });
    if (upErr) throw new Error(upErr.message || "Upload failed");
    const {
      data: { publicUrl },
    } = supabase.storage.from("postoll-media").getPublicUrl(path);
    uploaded.current.set(f, publicUrl);
    return publicUrl;
  }

  async function submit() {
    if (!canSubmit || lock.current) return;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("You are signed out. Please sign in again.");
      const scheduledTime = time.length === 5 ? `${time}:00` : time;

      if (editing && post) {
        const url = file ? await uploadOnce(user.id, file, "default") : reusedUrl;
        const res = await fetch("/api/calendar/posts", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: post.id,
            scheduled_date: date,
            scheduled_time: scheduledTime,
            timezone,
            media_url: url,
            caption,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || "Failed to reschedule post");
        const used = json.post?.scheduled_time
          ? String(json.post.scheduled_time).slice(0, 5)
          : time;
        onChanged();
        onSaved(
          json.adjustedFromPastTime
            ? `Updated schedule to ${date} ${used} (next coming time today).`
            : `Updated schedule to ${date} ${used}.`
        );
        onClose();
        return;
      }

      const ok: string[] = [];
      const failed: { name: string; msg: string }[] = [];
      let adjustedTo: string | null = null;

      for (const item of plan) {
        const label = item.acc.account_name || item.acc.platform;
        try {
          if (!item.chosenFile) throw new Error("No file selected.");
          const url = await uploadOnce(
            user.id,
            item.chosenFile,
            item.chosenFile === file ? "default" : `${item.acc.platform.toLowerCase()}-${item.acc.id.slice(0, 6)}`
          );
          const res = await fetch("/api/calendar/posts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              scheduled_date: date,
              scheduled_time: scheduledTime,
              timezone,
              media_url: url,
              caption: item.finalCaption,
              account_id: item.acc.id,
              platform: item.acc.platform.toLowerCase(),
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json.error || "Could not schedule.");
          ok.push(item.acc.id);
          if (json.adjustedFromPastTime && json.post?.scheduled_time) {
            adjustedTo = String(json.post.scheduled_time).slice(0, 5);
          }
        } catch (e) {
          failed.push({ name: label, msg: e instanceof Error ? e.message : "Could not schedule." });
        }
      }

      if (ok.length > 0) onChanged();

      if (failed.length === 0) {
        onSaved(
          adjustedTo
            ? `That time had already passed today, so ${ok.length} post${ok.length > 1 ? "s were" : " was"} scheduled for the next coming time (${adjustedTo}) on ${date}.`
            : `Scheduled ${ok.length} post${ok.length > 1 ? "s" : ""} for ${date} at ${time}.`
        );
        onClose();
        return;
      }

      // Partial failure: keep the form open, remember what worked, retry only the rest.
      setDone((prev) => [...prev, ...ok]);
      setSelected((prev) => prev.filter((id) => !ok.includes(id)));
      setError(
        `${ok.length} of ${plan.length} scheduled. Not scheduled: ${failed
          .map((f) => `${f.name} (${f.msg})`)
          .join("; ")}. Fix the problem and press Schedule to retry only those.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  const summaryAccounts = plan.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-title"
    >
      <div
        className="flex max-h-[94vh] w-full flex-col rounded-t-2xl border shadow-2xl sm:max-w-2xl sm:rounded-2xl"
        style={{ backgroundColor: "#15151c", borderColor: "#2f2f3d", color: "#f4f4f6" }}
      >
        <div className="border-b border-zinc-800 px-5 py-4 sm:px-6">
          <h2 id="schedule-title" className="text-lg font-semibold sm:text-xl">
            {editing
              ? `Reschedule · ${post?.account_name || post?.platform || "Post"}`
              : `Schedule post · ${date}`}
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            {editing
              ? "Changes this post's time, file or caption without creating a duplicate."
              : "Pick a file, choose accounts and a time. Customise any account only if it needs its own file or text."}
          </p>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs leading-5 text-red-300"
            >
              {error}
            </p>
          )}

          {/* Media */}
          <section>
            <h3 className="text-sm font-semibold">{editing ? "Media" : "Default media"}</h3>
            <input
              ref={fileInput}
              type="file"
              accept="image/*,video/*"
              className="hidden"
              onChange={(e) => pickDefault(e.target.files?.[0] || null)}
            />
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInput.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") fileInput.current?.click();
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) pickDefault(dropped);
              }}
              className="mt-2 flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-dashed px-4 py-3.5 transition hover:border-violet-400"
              style={{
                backgroundColor: "#0d0d12",
                borderColor: file || reusedUrl ? "#7c3aed" : "#383847",
              }}
            >
              <div className="min-w-0 flex-1">
                {file ? (
                  <>
                    <p className="truncate text-sm font-medium text-white">{file.name}</p>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {mediaKindFromName(file.name, file.type) === "video" ? "Video" : mediaKindFromName(file.name, file.type) === "image" ? "Image" : "File"}{" "}
                      · {formatBytes(file.size)} · max 50 MB
                    </p>
                  </>
                ) : reusedUrl ? (
                  <>
                    <p className="truncate text-sm font-medium text-violet-200">Using the current media</p>
                    <p className="mt-0.5 text-xs text-zinc-400">Click to upload a different file</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-zinc-200">Click to upload or drag &amp; drop</p>
                    <p className="mt-0.5 text-xs text-zinc-400">Video or image · up to 50 MB · YouTube and TikTok need video</p>
                  </>
                )}
              </div>
              <span className="shrink-0 rounded-lg border border-[#383847] bg-[#1f1f29] px-3 py-1.5 text-xs font-medium text-violet-300">
                {file || reusedUrl ? "Change" : "Choose file"}
              </span>
            </div>
          </section>

          {/* Accounts */}
          {!editing && (
            <section>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Accounts ({selected.filter((id) => !done.includes(id)).length} selected)
                </h3>
                {accountsReady.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelected(allSelected ? [] : accountsReady.map((a) => a.id))
                    }
                    className="rounded-md border border-[#383847] bg-[#1f1f29] px-2.5 py-1 text-xs font-medium text-violet-300"
                  >
                    {allSelected ? "Deselect all" : "Select all"}
                  </button>
                )}
              </div>

              {accounts.length === 0 ? (
                <p className="mt-2 text-xs text-zinc-400">
                  No accounts connected yet.{" "}
                  <Link href="/accounts" className="text-violet-300 underline">
                    Connect one
                  </Link>
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {accounts.map((acc) => {
                    const isDone = done.includes(acc.id);
                    const checked = selected.includes(acc.id) && !isDone;
                    const item = plan.find((p) => p.acc.id === acc.id);
                    const rule = ruleFor(acc.platform);
                    const isOpen = Boolean(open[acc.id]);
                    const c = custom[acc.id] ?? EMPTY_CUSTOM;
                    return (
                      <li
                        key={acc.id}
                        className="rounded-xl border"
                        style={{
                          backgroundColor: checked ? "#1d1b2e" : "#14141c",
                          borderColor: isDone ? "#14532d" : checked ? "#7c3aed" : "#262632",
                        }}
                      >
                        <div className="flex items-center gap-3 px-3 py-2.5">
                          <input
                            id={`acc-${acc.id}`}
                            type="checkbox"
                            disabled={isDone}
                            checked={checked}
                            onChange={() =>
                              setSelected((prev) =>
                                prev.includes(acc.id)
                                  ? prev.filter((x) => x !== acc.id)
                                  : [...prev, acc.id]
                              )
                            }
                            className="h-4 w-4 shrink-0 accent-violet-500"
                          />
                          <label htmlFor={`acc-${acc.id}`} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                            <span
                              className={`h-2.5 w-2.5 shrink-0 rounded-full ${PLATFORM_DOT[acc.platform.toLowerCase()] ?? "bg-zinc-500"}`}
                              aria-hidden
                            />
                            <span className="truncate text-sm font-medium">
                              {acc.account_name || acc.id}
                            </span>
                            <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-zinc-300">
                              {rule.label}
                            </span>
                          </label>
                          {isDone ? (
                            <span className="shrink-0 text-xs font-semibold text-emerald-300">Scheduled ✓</span>
                          ) : (
                            checked && (
                              <button
                                type="button"
                                onClick={() => setOpen((p) => ({ ...p, [acc.id]: !isOpen }))}
                                aria-expanded={isOpen}
                                className="shrink-0 rounded-md border border-[#383847] px-2.5 py-1 text-[11px] font-medium text-violet-300 hover:border-violet-400"
                              >
                                {hasCustom(acc.id) ? "Customised" : "Customise"} {isOpen ? "▴" : "▾"}
                              </button>
                            )
                          )}
                        </div>

                        {checked && item && (item.errors.length > 0 || item.warnings.length > 0) && (
                          <div className="space-y-1 border-t border-zinc-800/80 px-3 py-2">
                            {item.errors.map((m) => (
                              <p key={m} className="text-[11px] leading-4 text-rose-300">
                                ✕ {m}
                              </p>
                            ))}
                            {item.warnings.map((m) => (
                              <p key={m} className="text-[11px] leading-4 text-amber-300">
                                ! {m}
                              </p>
                            ))}
                          </div>
                        )}

                        {checked && isOpen && (
                          <div className="space-y-3 border-t border-zinc-800/80 px-3 py-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-[11px] font-medium text-zinc-300">File for this account</p>
                                <p className="truncate text-[11px] text-zinc-500">
                                  {c.file ? `${c.file.name} · ${formatBytes(c.file.size)}` : "Using the default media"}
                                </p>
                              </div>
                              <input
                                ref={(el) => {
                                  accountInputs.current[acc.id] = el;
                                }}
                                type="file"
                                accept="image/*,video/*"
                                className="hidden"
                                onChange={(e) => setCustomFor(acc.id, { file: e.target.files?.[0] || null })}
                              />
                              <div className="flex shrink-0 gap-2">
                                {c.file && (
                                  <button
                                    type="button"
                                    onClick={() => setCustomFor(acc.id, { file: null })}
                                    className="rounded border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-rose-400"
                                  >
                                    Use default
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => accountInputs.current[acc.id]?.click()}
                                  className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-violet-400"
                                >
                                  {c.file ? "Change" : "Select file"}
                                </button>
                              </div>
                            </div>
                            <textarea
                              value={c.caption}
                              onChange={(e) => setCustomFor(acc.id, { caption: e.target.value })}
                              placeholder="Caption for this account (blank = use the default caption)"
                              rows={3}
                              className="w-full rounded-lg border border-[#2c2c38] bg-[#0d0d12] p-2.5 text-xs text-white"
                            />
                            <input
                              value={c.hashtags}
                              onChange={(e) => setCustomFor(acc.id, { hashtags: e.target.value })}
                              placeholder="Hashtags for this account (blank = use the default hashtags)"
                              className="w-full rounded-lg border border-[#2c2c38] bg-[#0d0d12] p-2.5 text-xs text-white"
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <Link href="/accounts" className="mt-2 inline-block text-xs text-violet-300">
                Connect another account →
              </Link>
            </section>
          )}

          {/* Caption + hashtags */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{editing ? "Caption" : "Default caption"}</h3>
              <span className="text-[11px] text-zinc-500">{caption.length} characters</span>
            </div>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write a caption or description…"
              rows={4}
              className="w-full rounded-lg border border-[#2e2e38] bg-[#0d0d12] p-3 text-sm text-white"
            />
            {!editing && (
              <div>
                <h3 className="text-sm font-semibold">Default hashtags</h3>
                <input
                  value={hashtags}
                  onChange={(e) => setHashtags(e.target.value)}
                  placeholder="growth reels marketing  (the # is added for you)"
                  className="mt-2 w-full rounded-lg border border-[#2e2e38] bg-[#0d0d12] p-3 text-sm text-white"
                />
                {defaultTags.length > 0 && (
                  <p className="mt-1.5 break-words text-[11px] text-violet-300">
                    {defaultTags.join(" ")}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* When */}
          <section>
            <h3 className="text-sm font-semibold">When</h3>
            <p className="mt-1 text-xs text-zinc-400">
              {date} · 24-hour time ({timezone})
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <TimePicker24 value={time} onChange={setTime} />
              {date === todayKey && (
                <div className="flex gap-2">
                  {[5, 30, 60].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setTime(addMinutesHHMM(currentHHMM(timezone), m))}
                      className="rounded-full border border-[#383847] px-3 py-1 text-[11px] font-medium text-zinc-300 hover:border-violet-400"
                    >
                      {m === 60 ? "In 1 hour" : `In ${m} min`}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {isPastToday && (
              <p className="mt-2 text-xs text-amber-300">
                This time has already passed today. Saving will use the next coming time (about 5 minutes from now).
              </p>
            )}
          </section>
        </div>

        <div className="flex flex-col gap-3 border-t border-zinc-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="text-xs text-zinc-400" aria-live="polite">
            {summaryAccounts === 0
              ? editing
                ? ""
                : "Choose at least one account."
              : blocking
                ? "Fix the items marked ✕ to continue."
                : `${summaryAccounts} post${summaryAccounts > 1 ? "s" : ""} · ${date} at ${time}`}
          </p>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-[#343442] bg-[#1d1d26] px-4 py-2 text-sm disabled:opacity-50"
            >
              {done.length > 0 ? "Close" : "Cancel"}
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={submit}
              className="rounded-xl bg-[#7C5CFF] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#6A48F5] disabled:opacity-40"
            >
              {saving
                ? "Saving…"
                : editing
                  ? "Update schedule"
                  : `Schedule${summaryAccounts > 1 ? ` (${summaryAccounts})` : ""}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
