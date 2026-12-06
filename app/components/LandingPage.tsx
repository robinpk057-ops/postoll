import Link from "next/link";
import type { ReactNode } from "react";
import type { HeroCmsContent, StatCmsItem } from "@/lib/cms-defaults";
import { PLAN_CONFIGS } from "@/lib/plans";
import StoryGallery, { type StoryItem } from "./StoryGallery";

/* Server-rendered so all text is in the first HTML (good for search and AI answers).
   Interactivity is limited to CSS animation and native <details> elements. */


const SITE = "https://postoll.com";

const PLATFORMS = [
  { id: "instagram", name: "Instagram", dot: "bg-pink-500", note: "Posts and Reels", needs: "Photo or video" },
  { id: "facebook", name: "Facebook", dot: "bg-blue-500", note: "Page posts and Reels", needs: "Photo or video" },
  { id: "youtube", name: "YouTube", dot: "bg-red-500", note: "Shorts and videos", needs: "Video only" },
  { id: "linkedin", name: "LinkedIn", dot: "bg-sky-600", note: "Profile and page posts", needs: "Photo or video" },
  { id: "tiktok", name: "TikTok", dot: "bg-cyan-400", note: "Short videos", needs: "Video only" },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: "What is Postoll?",
    a: "Postoll is an AI tool that creates social media posts and videos and publishes them to Instagram, Facebook, YouTube, LinkedIn and TikTok on a schedule. You upload your content or create it with AI, connect your accounts and choose when it goes out.",
  },
  {
    q: "Which social platforms does Postoll support?",
    a: "Instagram, Facebook, YouTube, LinkedIn and TikTok. YouTube and TikTok publish video only, so image posts are skipped on those two with a clear message.",
  },
  {
    q: "Do I need to keep my computer or phone on for posts to go out?",
    a: "No. Postoll publishes from the cloud at the times you set, even when you are offline.",
  },
  {
    q: "What happens if a post fails?",
    a: "Publish History shows the result for each platform in plain language. If you need to act, for example reconnect an expired login, it says exactly what to do. If the problem is on our side, it tells you to wait and our team is alerted automatically.",
  },
  {
    q: "Can Postoll create the content for me?",
    a: "Yes. Create AI makes images and short videos using the monthly credits included in your plan. You can also upload your own photos and videos and have Postoll schedule and publish them.",
  },
  {
    q: "How do I connect my accounts, and can I disconnect them?",
    a: "You connect through each platform's own sign-in screen, so Postoll never sees your passwords. You can disconnect an account at any time from the Accounts page, and you can request deletion of your data.",
  },
  {
    q: "How much does Postoll cost?",
    a: `Plans start at $${PLAN_CONFIGS.scheduler.yearlyMonthlyPriceUsd} a month billed yearly, or $${PLAN_CONFIGS.scheduler.monthlyPriceUsd} billed monthly. Higher plans add more workflows, daily uploads and AI credits.`,
  },
];

function jsonLd() {
  const prices = Object.values(PLAN_CONFIGS);
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Postoll",
      url: SITE,
      slogan: "Your feeds never sleep",
    },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Postoll",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description:
        "AI tool that creates social media posts and videos and publishes them to Instagram, Facebook, YouTube, LinkedIn and TikTok on a schedule.",
      url: SITE,
      offers: {
        "@type": "AggregateOffer",
        priceCurrency: "USD",
        lowPrice: Math.min(...prices.map((p) => p.yearlyMonthlyPriceUsd)),
        highPrice: Math.max(...prices.map((p) => p.monthlyPriceUsd)),
        offerCount: prices.length,
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const ICONS = {
  upload: <Svg><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></Svg>,
  link: <Svg><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></Svg>,
  send: <Svg><path d="M21 3 10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></Svg>,
  spark: <Svg><path d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></Svg>,
  calendar: <Svg><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></Svg>,
  clock: <Svg><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>,
  shield: <Svg><path d="M12 3l8 3v6c0 4.5-3.2 8.2-8 9-4.8-.8-8-4.5-8-9V6z" /><path d="M9 12l2 2 4-4" /></Svg>,
  chat: <Svg><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.5A8 8 0 1 1 21 12z" /></Svg>,
  flow: <Svg><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="12" r="2.5" /><path d="M8.5 6H12a3 3 0 0 1 3 3v.5M8.5 18H12a3 3 0 0 0 3-3v-.5" /></Svg>,
};

const FEATURES = [
  { icon: ICONS.upload, title: "Upload once, post everywhere", text: "Add a photo or video, pick the days and times, and Postoll publishes it to every platform you choose." },
  { icon: ICONS.spark, title: "Create with AI", text: "Make images and short videos with AI using the credits in your plan, then send them straight to your schedule." },
  { icon: ICONS.calendar, title: "30-day calendar", text: "See and plan a full month of posts in one place, and move a post to a new time in a click." },
  { icon: ICONS.flow, title: "Automatic workflows", text: "Set a daily rhythm once. Each workflow keeps its own accounts, times and content queue." },
  { icon: ICONS.clock, title: "Clear Publish History", text: "Every post shows what happened on each platform and, if something failed, what to do next." },
  { icon: ICONS.chat, title: "Chaar, your assistant", text: "Ask Chaar why a post failed or how to fix a connection, in plain language." },
];

const STEPS = [
  { icon: ICONS.upload, title: "Add your content", text: "Upload your own photos and videos, or create them with AI." },
  { icon: ICONS.link, title: "Connect your accounts", text: "Sign in through each platform's own screen. Disconnect any time." },
  { icon: ICONS.send, title: "Postoll publishes", text: "Posts go out at your chosen times, and you see the result for every platform." },
];

const STYLES = `
@keyframes pl-chip { 0%,6% {opacity:0; transform:translateY(6px)} 14%,86% {opacity:1; transform:none} 96%,100% {opacity:0; transform:translateY(-4px)} }
@keyframes pl-bar { 0% {width:0} 70%,100% {width:100%} }
@keyframes pl-step { 0%,12% {opacity:.35; transform:scale(.96)} 22%,60% {opacity:1; transform:scale(1)} 80%,100% {opacity:.35; transform:scale(.96)} }
@keyframes pl-float { 0%,100% {transform:translateY(0)} 50% {transform:translateY(-6px)} }
.pl-chip { opacity:0; animation: pl-chip 9s ease-in-out infinite; }
.pl-bar { animation: pl-bar 9s ease-in-out infinite; }
.pl-step { opacity:.35; animation: pl-step 6s ease-in-out infinite; }
.pl-float { animation: pl-float 6s ease-in-out infinite; }
@keyframes pl-s1 { 0%,30% {opacity:1; transform:none} 36%,100% {opacity:0; transform:translateY(-8px)} }
@keyframes pl-s2 { 0%,30% {opacity:0; transform:translateY(8px)} 36%,63% {opacity:1; transform:none} 69%,100% {opacity:0; transform:translateY(-8px)} }
@keyframes pl-s3 { 0%,63% {opacity:0; transform:translateY(8px)} 69%,95% {opacity:1; transform:none} 100% {opacity:0} }
@keyframes pl-pa { 0%,42% {opacity:1} 50%,100% {opacity:0} }
@keyframes pl-pb { 0%,46% {opacity:0; transform:scale(.9)} 54%,92% {opacity:1; transform:none} 100% {opacity:0} }
@keyframes pl-rise { 0% {transform:translateY(24px); opacity:0} 15%,85% {transform:none; opacity:1} 100% {transform:translateY(-6px); opacity:0} }
@keyframes pl-grow { 0%,8% {transform:scaleY(.08)} 55%,90% {transform:scaleY(1)} 100% {transform:scaleY(.08)} }
.pl-s1 { animation: pl-s1 9s ease-in-out infinite; }
.pl-s2 { animation: pl-s2 9s ease-in-out infinite; }
.pl-s3 { animation: pl-s3 9s ease-in-out infinite; }
.pl-pa { animation: pl-pa 7s ease-in-out infinite; }
.pl-pb { opacity:0; animation: pl-pb 7s ease-in-out infinite; }
.pl-rise { animation: pl-rise 7s ease-in-out infinite; }
.pl-grow { transform-origin: bottom; animation: pl-grow 7s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .pl-s1, .pl-s2 { animation:none; opacity:0; }
  .pl-s3 { animation:none; opacity:1; }
  .pl-pa { animation:none; opacity:0; }
  .pl-pb, .pl-rise { animation:none; opacity:1; transform:none; }
  .pl-grow { animation:none; transform:none; }
  .pl-chip { animation:none; opacity:1; }
  .pl-bar { animation:none; width:100%; }
  .pl-step { animation:none; opacity:1; }
  .pl-float { animation:none; }
}
`;

function HeroDemo() {
  return (
    <div className="pl-float relative mx-auto w-full max-w-md" aria-hidden="true">
      <div className="absolute -inset-6 rounded-[2rem] bg-gradient-to-br from-violet-600/30 via-fuchsia-500/10 to-amber-400/20 blur-2xl" />
      <div className="relative rounded-3xl border border-white/10 bg-[#101018]/90 p-4 shadow-2xl backdrop-blur">
        <div className="flex items-center justify-between text-[11px] text-neutral-400">
          <span className="font-semibold text-neutral-200">Hill Fashion</span>
          <span>Today · 16:12</span>
        </div>
        <div className="mt-3 flex gap-3">
          <div className="relative h-28 w-24 shrink-0 overflow-hidden rounded-xl bg-gradient-to-br from-emerald-700 via-emerald-900 to-slate-900">
            <div className="absolute bottom-2 left-2 rounded bg-black/50 px-1.5 py-0.5 text-[10px] font-semibold">Video</div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold leading-snug">Autumn look #hillfashion #nyc</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="pl-bar h-full rounded-full bg-gradient-to-r from-violet-400 to-amber-300" />
            </div>
            <p className="mt-1.5 text-[11px] text-neutral-400">Publishing to 5 platforms</p>
          </div>
        </div>
        <ul className="mt-4 space-y-2">
          {PLATFORMS.map((p, i) => (
            <li
              key={p.id}
              className="pl-chip flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs"
              style={{ animationDelay: `${0.6 + i * 0.9}s` }}
            >
              <span className="flex items-center gap-2 font-semibold">
                <span className={`h-2 w-2 rounded-full ${p.dot}`} />
                {p.name}
              </span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">Posted ✓</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PlatformExplainer({ p, index }: { p: (typeof PLATFORMS)[number]; index: number }) {
  const steps = ["Connect", "Approve", "Posted"];
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <div className="flex items-center gap-2">
        <span className={`h-2.5 w-2.5 rounded-full ${p.dot}`} />
        <h3 className="text-base font-bold">{p.name}</h3>
      </div>
      <p className="mt-1 text-xs text-neutral-400">{p.note} · {p.needs}</p>
      <ol className="mt-4 flex items-center gap-2" aria-label={`${p.name} connection steps`}>
        {steps.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2">
            <span
              className="pl-step flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-violet-400/50 bg-violet-500/20 text-xs font-bold"
              style={{ animationDelay: `${i * 2 + index * 0.3}s` }}
            >
              {i + 1}
            </span>
            <span className="text-[11px] font-semibold text-neutral-300">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}


const SCENES = [
  { id: "instagram", name: "Instagram", dot: "bg-pink-500", grad: "from-pink-500 via-fuchsia-600 to-orange-400", line: "Your Reel goes live at 18:30" },
  { id: "youtube", name: "YouTube", dot: "bg-red-500", grad: "from-red-600 via-red-700 to-rose-900", line: "Your Short uploads by itself" },
  { id: "tiktok", name: "TikTok", dot: "bg-cyan-400", grad: "from-cyan-400 via-slate-800 to-fuchsia-600", line: "Next video leaves your queue" },
  { id: "facebook", name: "Facebook", dot: "bg-blue-500", grad: "from-blue-500 via-blue-700 to-indigo-900", line: "Page post published on time" },
  { id: "linkedin", name: "LinkedIn", dot: "bg-sky-600", grad: "from-sky-500 via-sky-700 to-slate-900", line: "Professional update shared" },
];

function Scene({ s, index, wide }: { s: (typeof SCENES)[number]; index: number; wide?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 ${wide ? "md:col-span-2" : ""}`}>
      <div className="flex items-center gap-2">
        <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} />
        <h3 className="text-sm font-bold">{s.name}</h3>
      </div>
      <div className="relative mx-auto mt-4 h-56 w-32 overflow-hidden rounded-2xl border border-white/10 bg-black/40" aria-hidden="true">
        <div className={`pl-rise absolute inset-2 flex items-center justify-center rounded-xl bg-gradient-to-br ${s.grad}`} style={{ animationDelay: `${index * 0.4}s` }}>
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-lg">▶</span>
        </div>
        <div className="absolute inset-x-2 bottom-2 text-center text-[11px] font-semibold">
          <span className="pl-pa absolute inset-x-0 rounded-full bg-black/60 px-2 py-1" style={{ animationDelay: `${index * 0.4}s` }}>Uploading…</span>
          <span className="pl-pb absolute inset-x-0 rounded-full bg-emerald-500 px-2 py-1 text-[#04130b]" style={{ animationDelay: `${index * 0.4}s` }}>Live ✓</span>
          <span className="invisible block px-2 py-1">.</span>
        </div>
      </div>
      <p className="mt-4 text-center text-sm text-neutral-300">{s.line}</p>
    </div>
  );
}

function Storyboard() {
  const stages = [
    { cls: "pl-s1", icon: "⬆", title: "1. Add your video", text: "Upload it, or create it with AI." },
    { cls: "pl-s2", icon: "🗓", title: "2. Pick the time", text: "Choose days and times once." },
    { cls: "pl-s3", icon: "✓", title: "3. Posted everywhere", text: "Five platforms, one schedule." },
  ];
  return (
    <div className="overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-violet-600/20 via-white/[0.03] to-amber-400/10 p-6 md:col-span-2 lg:row-span-2">
      <h3 className="text-sm font-bold uppercase tracking-widest text-violet-200">From idea to posted</h3>
      <div className="relative mt-6 h-64 sm:h-72" aria-hidden="true">
        {stages.map((st) => (
          <div key={st.title} className={`${st.cls} absolute inset-0 flex flex-col items-center justify-center text-center`}>
            <span className="flex h-20 w-20 items-center justify-center rounded-3xl bg-white/10 text-4xl">{st.icon}</span>
            <p className="mt-5 text-xl font-black">{st.title}</p>
            <p className="mt-1 text-sm text-neutral-300">{st.text}</p>
            {st.cls === "pl-s3" && (
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {PLATFORMS.map((p) => (
                  <span key={p.id} className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/10 px-2.5 py-1 text-[11px] font-semibold">
                    <span className={`h-1.5 w-1.5 rounded-full ${p.dot}`} />{p.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="sr-only">Add your video, pick the time, and Postoll posts it to all five platforms.</p>
    </div>
  );
}

function GrowthCard() {
  const bars = [18, 26, 34, 46, 58, 72, 90];
  return (
    <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] p-5 md:col-span-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">Consistency builds an audience</h3>
        <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-wider text-neutral-400">Illustration</span>
      </div>
      <div className="mt-5 flex h-32 items-end gap-2" aria-hidden="true">
        {bars.map((h, i) => (
          <div key={i} className="pl-grow flex-1 rounded-t-md bg-gradient-to-t from-violet-600 to-amber-300" style={{ height: `${h}%`, animationDelay: `${i * 0.12}s` }} />
        ))}
      </div>
      <p className="mt-4 text-sm text-neutral-300">Posting on a steady schedule is what grows a feed. Postoll keeps the schedule running, so you do not have to.</p>
    </div>
  );
}

export default function LandingPage({
  stories = [],
}: {
  hero?: HeroCmsContent;
  stats?: StatCmsItem[];
  stories?: StoryItem[];
}) {
  const plans = Object.values(PLAN_CONFIGS);
  const cta =
    "inline-flex min-h-12 items-center justify-center rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 px-6 text-sm font-bold text-[#1a1205] shadow-lg shadow-orange-500/20 transition hover:brightness-110";
  const ghost =
    "inline-flex min-h-12 items-center justify-center rounded-xl border border-white/20 px-6 text-sm font-semibold text-white transition hover:bg-white/10";

  return (
    <div className="min-h-screen bg-[#08080C] text-white selection:bg-violet-500 selection:text-white">
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd() }} />

      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#08080C]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-10">
          <Link href="/" className="flex items-center gap-3" aria-label="Postoll home">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl text-lg font-black text-white" style={{ background: "linear-gradient(135deg, #7C5CFF 0%, #EC4899 100%)" }}>P</span>
            <span className="text-xl font-black tracking-tight">Postoll</span>
          </Link>
          <nav className="hidden items-center gap-7 text-sm font-semibold text-neutral-300 md:flex" aria-label="Main">
            <a href="#showcase" className="hover:text-white">Showcase</a>
            <a href="#features" className="hover:text-white">Features</a>
            <a href="#how-it-works" className="hover:text-white">How it works</a>
            <a href="#platforms" className="hover:text-white">Platforms</a>
            <a href="#pricing" className="hover:text-white">Pricing</a>
            <a href="#faq" className="hover:text-white">FAQ</a>
          </nav>
          <div className="flex items-center gap-2.5">
            <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-semibold text-neutral-200 hover:text-white">Log in</Link>
            <Link href="/signup" className="inline-flex min-h-10 items-center rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 px-4 text-sm font-bold text-[#1a1205] hover:brightness-110">Get started</Link>
          </div>
        </div>
      </header>

      <main>
        {/* HERO */}
        <section className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:gap-16 lg:px-10 lg:py-20">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-violet-400/40 bg-violet-500/15 px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-violet-200">
              Your feeds never sleep
            </p>
            <h1 className="mt-5 text-4xl font-black leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
              AI social media scheduler that{" "}
              <span className="bg-gradient-to-r from-violet-300 via-fuchsia-300 to-amber-300 bg-clip-text text-transparent">creates and posts for you</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-neutral-300 sm:text-lg">
              Postoll is an AI tool that creates social media posts and videos and publishes them to Instagram, Facebook, YouTube, LinkedIn and TikTok on a schedule.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/signup" className={cta}>Get started</Link>
              <a href="#how-it-works" className={ghost}>See how it works</a>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-neutral-400">
              <li>✓ 5 platforms, one schedule</li>
              <li>✓ Failures explained in plain language</li>
              <li>✓ Posts even when you are offline</li>
            </ul>
          </div>
          <HeroDemo />
        </section>

        {/* PLATFORM STRIP */}
        <section className="border-y border-white/10 bg-white/[0.02]" aria-label="Supported platforms">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-8 gap-y-3 px-4 py-5 text-sm font-semibold text-neutral-300 sm:px-6">
            <span className="text-xs uppercase tracking-widest text-neutral-500">Publishes to</span>
            {PLATFORMS.map((p) => (
              <span key={p.id} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${p.dot}`} />{p.name}</span>
            ))}
          </div>
        </section>

        {/* SHOWCASE: code-drawn motion, no media to download */}
        <section id="showcase" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-10">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">See Postoll in motion</h2>
          <p className="mt-3 max-w-2xl text-neutral-300">What happens after you press schedule, on every platform.</p>
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Storyboard />
            <Scene s={SCENES[0]} index={0} />
            <Scene s={SCENES[1]} index={1} />
            <Scene s={SCENES[2]} index={2} />
            <Scene s={SCENES[3]} index={3} />
            <Scene s={SCENES[4]} index={4} wide />
            <GrowthCard />
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section id="how-it-works" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-10">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">How does Postoll post for me?</h2>
          <p className="mt-3 max-w-2xl text-neutral-300">Three steps, then it runs on its own.</p>
          <ol className="mt-10 grid gap-5 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/20 text-violet-200">{s.icon}</span>
                  <span className="text-sm font-bold text-neutral-500">Step {i + 1}</span>
                </div>
                <h3 className="mt-4 text-lg font-bold">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-300">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* FEATURES */}
        <section id="features" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-10">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">What can Postoll do?</h2>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <article key={f.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 transition hover:border-violet-400/40 hover:bg-white/[0.05]">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-fuchsia-500/15 text-fuchsia-200">{f.icon}</span>
                <h3 className="mt-4 text-lg font-bold">{f.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-300">{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* STORIES: hidden until real stories are added in Admin */}
        {stories.length > 0 && (
          <section id="stories" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-10">
            <h2 className="text-3xl font-black tracking-tight sm:text-4xl">Made with Postoll</h2>
            <p className="mt-3 max-w-2xl text-neutral-300">Real posts from real accounts, updated every week.</p>
            <StoryGallery items={stories} />
          </section>
        )}

        {/* PLATFORMS */}
        <section id="platforms" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-10">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">How do I connect my social accounts?</h2>
          <p className="mt-3 max-w-2xl text-neutral-300">
            You sign in on each platform&apos;s own screen and approve only what Postoll needs to publish. Postoll never sees your password, and you can disconnect at any time.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PLATFORMS.map((p, i) => (
              <PlatformExplainer key={p.id} p={p} index={i} />
            ))}
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-400/20 bg-emerald-500/5 p-5 text-sm text-neutral-200">
              <span className="text-emerald-300">{ICONS.shield}</span>
              <span>Your data stays yours. <Link href="/data-deletion" className="font-semibold underline">Request deletion</Link> any time.</span>
            </div>
          </div>
        </section>

        {/* PRICING */}
        <section id="pricing" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:px-10">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">How much does Postoll cost?</h2>
          <p className="mt-3 max-w-2xl text-neutral-300">Pick a plan by how many workflows and AI credits you need. Save when you pay yearly.</p>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {plans.map((p) => (
              <article
                key={p.id}
                className={`relative flex flex-col rounded-2xl border p-6 ${p.badge ? "border-amber-300/60 bg-amber-300/[0.06]" : "border-white/10 bg-white/[0.03]"}`}
              >
                {p.badge && <span className="absolute -top-3 left-6 rounded-full bg-amber-300 px-3 py-0.5 text-[11px] font-bold text-[#1a1205]">{p.badge}</span>}
                <h3 className="text-lg font-bold">{p.name}</h3>
                <p className="mt-3 text-4xl font-black">${p.yearlyMonthlyPriceUsd}<span className="text-sm font-semibold text-neutral-400"> /mo</span></p>
                <p className="mt-1 text-xs text-neutral-400">billed yearly, or ${p.monthlyPriceUsd} billed monthly</p>
                <ul className="mt-5 space-y-2 text-sm text-neutral-200">
                  <li>✓ {p.maxWorkflows} active workflow{p.maxWorkflows > 1 ? "s" : ""}</li>
                  <li>✓ Up to {p.maxManualUploadsPerDay} uploads a day</li>
                  <li>✓ {p.monthlyAiCredits} AI credits a month</li>
                  <li>✓ All 5 platforms</li>
                </ul>
                <Link href="/signup" className={`mt-6 ${p.badge ? cta : ghost}`}>Choose {p.name}</Link>
              </article>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="mx-auto max-w-3xl scroll-mt-20 px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">Frequently asked questions</h2>
          <div className="mt-8 divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03]">
            {FAQ.map((f) => (
              <details key={f.q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-bold">
                  {f.q}
                  <span className="text-violet-300 transition group-open:rotate-45" aria-hidden="true">+</span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-neutral-300">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="mx-auto max-w-5xl px-4 pb-20 sm:px-6">
          <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-violet-600/25 via-fuchsia-500/10 to-amber-400/15 px-6 py-12 text-center sm:px-12">
            <h2 className="text-3xl font-black tracking-tight sm:text-4xl">Your feeds never sleep. Neither does Postoll.</h2>
            <p className="mx-auto mt-3 max-w-xl text-neutral-200">Set your schedule once and let it run.</p>
            <Link href="/signup" className={`mt-7 ${cta}`}>Get started</Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-[#07070B] py-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 text-sm text-neutral-400 sm:px-6 lg:px-10">
          <p>© {new Date().getFullYear()} Postoll. Your feeds never sleep.</p>
          <nav className="flex flex-wrap gap-5" aria-label="Footer">
            <Link href="/login" className="hover:text-white">Log in</Link>
            <Link href="/signup" className="hover:text-white">Sign up</Link>
            <Link href="/privacy" className="hover:text-white">Privacy</Link>
            <Link href="/terms" className="hover:text-white">Terms</Link>
            <Link href="/data-deletion" className="hover:text-white">Data deletion</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
