"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import Sidebar from "@/components/layout/Sidebar";
import Header from "@/components/layout/Header";
import { DEFAULT_BANNER_CONTENT, type BannerCmsContent } from "@/lib/cms-defaults";

const BANNER_TTL_MS = 5 * 60 * 1000;
let bannerCache: { value: BannerCmsContent; at: number } | null = null;

/** True when a persistent shell (see AppFrame) already wraps the page. */
export const ShellContext = createContext(false);

/**
 * Pages still wrap themselves in <AppShell>. When the persistent frame is
 * already present this becomes a pass-through, so the sidebar and header
 * stay mounted across navigation instead of re-rendering on every page.
 */
export default function AppShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const inside = useContext(ShellContext);
  if (inside) return <>{children}</>;
  return <ShellView>{children}</ShellView>;
}

export function ShellView({
  children,
}: {
  children: React.ReactNode;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [banner, setBanner] = useState<BannerCmsContent>(
    bannerCache?.value ?? DEFAULT_BANNER_CONTENT
  );

  useEffect(() => {
    // The banner rarely changes, so fetch it at most once every 5 minutes
    // instead of on every page navigation.
    if (bannerCache && Date.now() - bannerCache.at < BANNER_TTL_MS) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/app-banner", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { banner?: BannerCmsContent };
        if (data.banner) {
          const value = { ...DEFAULT_BANNER_CONTENT, ...data.banner };
          bannerCache = { value, at: Date.now() };
          if (active) setBanner(value);
        }
      } catch {
        // Non-blocking banner fetch
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div
      className="flex min-h-screen"
      style={{
        background: "var(--background)",
        color: "var(--foreground)",
      }}
    >
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Header onOpenMobileMenu={() => setMobileMenuOpen(true)} />

        {banner.enabled && banner.message && (
          <div className="border-b border-[#7C5CFF]/30 bg-[#7C5CFF]/15 px-4 py-2.5 text-xs text-white sm:px-6 md:px-8">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{banner.message}</p>
              {banner.ctaText && banner.ctaHref && (
                <Link
                  href={banner.ctaHref}
                  className="rounded-full bg-[#7C5CFF] px-3.5 py-1 text-xs font-bold text-white transition hover:bg-[#6A48F5]"
                >
                  {banner.ctaText}
                </Link>
              )}
            </div>
          </div>
        )}

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
