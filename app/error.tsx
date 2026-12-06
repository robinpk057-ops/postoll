"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    fetch("/api/incidents/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: error?.message || "Unhandled React error",
        route: typeof window !== "undefined" ? window.location.pathname : "/",
      }),
    }).catch(() => {});
  }, [error]);

  return (
    <main
      className="flex min-h-screen items-center justify-center px-4"
      style={{ background: "var(--background)", color: "var(--foreground)" }}
    >
      <div className="max-w-md text-center">
        <p className="text-sm font-semibold uppercase tracking-widest text-rose-300">Something went wrong</p>
        <h1 className="mt-3 text-2xl font-bold">This page could not load</h1>
        <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
          This is on our side, not yours. Your scheduled posts are not affected. Please try again in a moment.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="min-h-10 rounded-xl bg-violet-500 px-5 text-sm font-semibold text-white hover:bg-violet-400"
          >
            Try again
          </button>
          <Link href="/" className="inline-flex min-h-10 items-center rounded-xl border px-5 text-sm font-semibold" style={{ borderColor: "var(--border)" }}>
            Go home
          </Link>
        </div>
      </div>
    </main>
  );
}
