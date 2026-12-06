"use client";

import { useEffect, useRef, useState } from "react";

export type StoryItem = {
  title: string;
  platform?: string;
  result?: string;
  mediaUrl?: string;
  posterUrl?: string;
  mediaType?: "video" | "image";
  date?: string;
};

/** Loads media only when the card is near the viewport, so the page stays fast. */
function LazyMedia({ item }: { item: StoryItem }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className="absolute inset-0 bg-gradient-to-br from-violet-900/40 via-slate-900 to-slate-950">
      {near && item.mediaUrl && (item.mediaType === "video" ? (
        <video
          src={item.mediaUrl}
          poster={item.posterUrl}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          className="h-full w-full object-cover"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.mediaUrl} alt={item.title} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ))}
    </div>
  );
}

export default function StoryGallery({ items }: { items: StoryItem[] }) {
  const shown = items.slice(0, 8);
  return (
    <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {shown.map((s, i) => (
        <article
          key={`${s.title}-${i}`}
          className={`group relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] ${
            i === 0 ? "col-span-2 row-span-2" : ""
          }`}
        >
          <div className={`relative w-full ${i === 0 ? "aspect-[4/5] sm:aspect-square" : "aspect-[4/5]"}`}>
            <LazyMedia item={s} />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-3 sm:p-4">
              <h3 className="text-sm font-bold leading-snug sm:text-base">{s.title}</h3>
              {s.result && <p className="mt-0.5 line-clamp-2 text-xs text-neutral-200 sm:text-sm">{s.result}</p>}
              {(s.platform || s.date) && (
                <p className="mt-1 text-[10px] uppercase tracking-wider text-neutral-300">{[s.platform, s.date].filter(Boolean).join(" · ")}</p>
              )}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
