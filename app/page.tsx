import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import {
  DEFAULT_HERO_CONTENT,
  DEFAULT_STATS_CONTENT,
  getCmsSections,
  type HeroCmsContent,
  type StatCmsItem,
} from "@/lib/cms";
import LandingPage from "@/app/components/LandingPage";
import ContentLibraryDashboard from "@/app/components/ContentLibraryDashboard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Postoll — AI Social Media Studio & Automated Scheduler",
  description:
    "Postoll is an AI tool that creates social media posts and videos and publishes them to Instagram, Facebook, YouTube, LinkedIn and TikTok on a schedule.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Postoll — AI Social Media Studio & Automated Scheduler",
    description:
      "Postoll is an AI tool that creates social media posts and videos and publishes them to Instagram, Facebook, YouTube, LinkedIn and TikTok on a schedule.",
    url: "https://postoll.com",
    siteName: "Postoll",
    type: "website",
  },
};

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    return <ContentLibraryDashboard />;
  }

  const cms = await getCmsSections(["home.hero", "home.stats", "home.stories"]);
  const heroRaw = cms.get("home.hero") || {};
  const statsRaw = cms.get("home.stats") || {};

  const hero: HeroCmsContent = {
    ...DEFAULT_HERO_CONTENT,
    ...(heroRaw as Partial<HeroCmsContent>),
  };

  const stats: StatCmsItem[] = Array.isArray(statsRaw.items)
    ? (statsRaw.items as StatCmsItem[])
    : DEFAULT_STATS_CONTENT;

  const storiesRaw = cms.get("home.stories") || {};
  const stories = Array.isArray(storiesRaw.items)
    ? (storiesRaw.items as Array<{ title: string }>).filter((s) => s && typeof s.title === "string")
    : [];

  return <LandingPage hero={hero} stats={stats} stories={stories} />;
}
