"use client";

import { useEffect, useState } from "react";

type Story = {
  title: string;
  platform?: string;
  result?: string;
  mediaUrl?: string;
  posterUrl?: string;
  mediaType?: "video" | "image";
  date?: string;
};

const PLATFORMS = ["", "Instagram", "YouTube", "TikTok", "Facebook", "LinkedIn"];
const MAX_STORIES = 8;

export default function StoriesEditor() {
  const [items, setItems] = useState<Story[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/cms", { cache: "no-store" });
        const data = (await res.json()) as { sections?: { section_key: string; content: { items?: Story[] } }[] };
        const row = data.sections?.find((s) => s.section_key === "home.stories");
        if (active && Array.isArray(row?.content?.items)) setItems(row.content.items as Story[]);
      } catch {
        // start empty
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const update = (i: number, patch: Partial<Story>) =>
    setItems((prev) => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  async function upload(i: number, file: File | undefined, field: "mediaUrl" | "posterUrl") {
    if (!file) return;
    setBusy(`${field}-${i}`);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || "Upload failed");
      update(i, field === "mediaUrl" ? { mediaUrl: data.url, mediaType: file.type.startsWith("video/") ? "video" : "image" } : { posterUrl: data.url });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Upload failed" });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setMsg(null);
    try {
      const clean = items.filter((s) => s.title.trim() && s.mediaUrl);
      const res = await fetch("/api/admin/cms", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section_key: "home.stories", content: { items: clean } }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setItems(clean);
      setMsg({ ok: true, text: `Saved ${clean.length} stor${clean.length === 1 ? "y" : "ies"}. The home page updates on the next load.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Save failed" });
    } finally {
      setBusy(null);
    }
  }

  const input = "mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white";

  return (
    <section className="space-y-5 rounded-3xl border border-white/10 bg-[#0D0D10] p-6 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Weekly success stories</h2>
          <p className="text-xs text-neutral-400">
            Shown on the home page as &quot;Made with Postoll&quot;. Use real posts only. The first story is shown largest. Up to {MAX_STORIES}.
          </p>
        </div>
        <button
          type="button"
          onClick={save}
          disabled={busy === "save" || !loaded}
          className="rounded-xl bg-[#7C5CFF] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#6A48F5] disabled:opacity-50"
        >
          {busy === "save" ? "Saving..." : "Save stories"}
        </button>
      </div>

      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}

      <div className="space-y-4">
        {items.map((s, i) => (
          <div key={i} className="grid gap-3 rounded-2xl border border-white/10 p-4 md:grid-cols-2">
            <label className="block text-xs font-semibold text-neutral-300">Title
              <input className={input} value={s.title} onChange={(e) => update(i, { title: e.target.value })} placeholder="Hill Fashion autumn reel" />
            </label>
            <label className="block text-xs font-semibold text-neutral-300">Result (one line, real facts only)
              <input className={input} value={s.result ?? ""} onChange={(e) => update(i, { result: e.target.value })} placeholder="Posted to 3 platforms from one upload" />
            </label>
            <label className="block text-xs font-semibold text-neutral-300">Platform
              <select className={input} value={s.platform ?? ""} onChange={(e) => update(i, { platform: e.target.value })}>
                {PLATFORMS.map((p) => <option key={p} value={p}>{p || "Any / several"}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-neutral-300">Date label
              <input className={input} value={s.date ?? ""} onChange={(e) => update(i, { date: e.target.value })} placeholder="Dec 2026" />
            </label>
            <label className="block text-xs font-semibold text-neutral-300">Video or image (mp4, webm, jpg, png, webp, up to 25 MB)
              <input type="file" accept="video/mp4,video/webm,image/jpeg,image/png,image/webp" className={input} onChange={(e) => upload(i, e.target.files?.[0], "mediaUrl")} />
              <span className="mt-1 block text-[11px] text-neutral-400">{busy === `mediaUrl-${i}` ? "Uploading..." : s.mediaUrl ? `Uploaded (${s.mediaType})` : "Required"}</span>
            </label>
            <label className="block text-xs font-semibold text-neutral-300">Poster image for video (optional, loads first)
              <input type="file" accept="image/jpeg,image/png,image/webp" className={input} onChange={(e) => upload(i, e.target.files?.[0], "posterUrl")} />
              <span className="mt-1 block text-[11px] text-neutral-400">{busy === `posterUrl-${i}` ? "Uploading..." : s.posterUrl ? "Uploaded" : "None"}</span>
            </label>
            <div className="flex gap-2 md:col-span-2">
              <button type="button" disabled={i === 0} onClick={() => setItems((p) => { const n = [...p]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs disabled:opacity-40">Move up</button>
              <button type="button" onClick={() => setItems((p) => p.filter((_, idx) => idx !== i))} className="rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs text-rose-300">Remove</button>
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled={items.length >= MAX_STORIES}
        onClick={() => setItems((p) => [...p, { title: "", date: new Date().toLocaleDateString(undefined, { month: "short", year: "numeric" }) }])}
        className="rounded-xl border border-white/20 px-4 py-2 text-xs font-semibold hover:bg-white/10 disabled:opacity-40"
      >
        + Add story
      </button>
    </section>
  );
}
