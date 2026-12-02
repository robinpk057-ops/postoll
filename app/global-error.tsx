"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    fetch("/api/incidents/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: error?.message || "Unhandled React global error",
        route: typeof window !== "undefined" ? window.location.pathname : "/",
      }),
    }).catch(() => {});
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col items-center justify-center bg-[#0B0B0F] p-6 text-white">
        <div className="max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#141418] p-6 text-center">
          <h2 className="text-lg font-bold">Something went wrong</h2>
          <p className="text-xs text-neutral-300">
            Our monitoring system has been notified automatically.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-xl bg-[#7C5CFF] px-4 py-2 text-xs font-bold text-white"
          >
            Try Again
          </button>
        </div>
      </body>
    </html>
  );
}
