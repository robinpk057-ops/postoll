import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "The terms that apply when you use Postoll to create, schedule and publish social media content to Instagram, Facebook, YouTube, LinkedIn and TikTok.",
  alternates: { canonical: "/terms" },
};

const UPDATED = "6 December 2026";
const CONTACT = "robinpk057@gmail.com";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-bold tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-neutral-300">{children}</div>
    </section>
  );
}

const ext = "font-semibold text-white underline";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#08080C] text-white">
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <Link href="/" className="font-bold">Postoll</Link>
          <Link href="/privacy" className="text-sm text-neutral-400 hover:text-white">Privacy policy</Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 pb-24 pt-12">
        <p className="text-xs font-semibold uppercase tracking-widest text-neutral-500">Legal</p>
        <h1 className="mt-2 text-4xl font-black tracking-tight">Terms of Service</h1>
        <p className="mt-2 text-sm text-neutral-400">Last updated: {UPDATED}</p>

        <Section title="1. Agreement">
          <p>
            These Terms govern your use of Postoll, an online service that helps you create, schedule and publish social media content
            (the &quot;Service&quot;). By creating an account or using the Service you agree to these Terms and to our{" "}
            <Link href="/privacy" className={ext}>Privacy Policy</Link>. If you use Postoll for a business, you confirm you are allowed to accept these Terms for it.
          </p>
        </Section>

        <Section title="2. What Postoll does">
          <p>
            Postoll lets you upload or create images and videos, connect your own social media accounts, and publish to them at times you choose.
            Publishing happens through the official interfaces of Instagram, Facebook, YouTube, LinkedIn and TikTok, using the permissions you approve.
          </p>
        </Section>

        <Section title="3. Your account">
          <p>
            You must give accurate information, keep your login secure and tell us about any unauthorised use. You are responsible for activity under your account.
            You must be old enough to enter a binding contract where you live, and at least the minimum age required by each connected platform.
          </p>
        </Section>

        <Section title="4. Connecting social accounts">
          <p>
            You connect accounts through each platform&apos;s own sign-in screen. Postoll never receives your password. You confirm that you own or are authorised to manage every account you connect.
            You can disconnect an account at any time from the Accounts page, and you can ask us to delete your data from the{" "}
            <Link href="/data-deletion" className={ext}>data deletion page</Link>.
          </p>
          <p>Connecting an account means you also agree to that platform&apos;s own terms, including:</p>
          <ul className="list-disc space-y-1 pl-6">
            <li><a className={ext} href="https://www.facebook.com/terms" target="_blank" rel="noopener noreferrer">Meta (Facebook) Terms</a> and the <a className={ext} href="https://help.instagram.com/581066165581870" target="_blank" rel="noopener noreferrer">Instagram Terms of Use</a></li>
            <li><a className={ext} href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube Terms of Service</a> and the <a className={ext} href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a>. You can revoke Postoll&apos;s access to your Google data at any time in your <a className={ext} href="https://security.google.com/settings/security/permissions" target="_blank" rel="noopener noreferrer">Google security settings</a>.</li>
            <li><a className={ext} href="https://www.linkedin.com/legal/user-agreement" target="_blank" rel="noopener noreferrer">LinkedIn User Agreement</a></li>
            <li><a className={ext} href="https://www.tiktok.com/legal/terms-of-service" target="_blank" rel="noopener noreferrer">TikTok Terms of Service</a></li>
          </ul>
          <p>
            Platforms can change their rules, limits or access at any time. Postoll is not affiliated with or endorsed by Meta, Google, YouTube, LinkedIn or TikTok.
          </p>
        </Section>

        <Section title="5. Your content">
          <p>
            You keep ownership of the content you upload or create with Postoll. You give us a limited licence to store, process and transmit it only to run the Service, including publishing it to the accounts and times you choose.
            You are responsible for your content and for having the rights to publish it, including music, images, people&apos;s likenesses and brand material.
          </p>
        </Section>

        <Section title="6. AI-generated content">
          <p>
            Postoll can generate images, videos and captions with AI. AI output can be inaccurate or similar to other content. You must review it before it is published,
            and you are responsible for how you use it, including any disclosure of AI-generated content that a platform or law requires.
          </p>
        </Section>

        <Section title="7. Acceptable use">
          <p>You agree not to use Postoll to:</p>
          <ul className="list-disc space-y-1 pl-6">
            <li>publish illegal, hateful, harassing, deceptive, sexually explicit or infringing content, or content that exploits minors;</li>
            <li>send spam, run fake or misleading accounts, or manipulate engagement;</li>
            <li>break the rules of any connected platform, or try to bypass their limits;</li>
            <li>attack, probe, reverse engineer or overload the Service, or use it to build a competing product.</li>
          </ul>
          <p>We may remove content, pause publishing or suspend an account that breaks these rules or puts the Service or other users at risk.</p>
        </Section>

        <Section title="8. Plans, credits and payment">
          <p>
            Paid plans are billed in advance, monthly or yearly, through our payment provider (Stripe). Plans include a number of workflows, daily uploads and monthly AI credits as shown on the pricing section of our home page.
            Unused credits do not carry over unless the plan says so. You can cancel at any time; cancellation takes effect at the end of the current billing period.
            Except where the law requires otherwise, fees already paid are not refunded. We may change prices with notice before your next billing period.
          </p>
        </Section>

        <Section title="9. Availability and publishing results">
          <p>
            We work to publish on time, but we do not guarantee that every post will publish. Publishing depends on third-party platforms, your account permissions and your content meeting their rules.
            Publish History shows the result for each platform. If a post fails because of something on your side, such as an expired login, you must fix it; we may retry only where it is safe to do so.
          </p>
        </Section>

        <Section title="10. Termination">
          <p>
            You can stop using Postoll and delete your account at any time. We may suspend or end access if you break these Terms, if required by law or by a platform, or if your account is unpaid.
            After termination we handle your data as described in the Privacy Policy.
          </p>
        </Section>

        <Section title="11. Disclaimers and liability">
          <p>
            The Service is provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind to the extent the law allows.
            To the extent the law allows, Postoll is not liable for indirect or consequential loss, lost profits, lost followers or reach, or for content removed or accounts restricted by a platform,
            and our total liability for any claim is limited to the amount you paid for the Service in the 12 months before the claim.
            Nothing in these Terms limits liability that cannot be limited by law.
          </p>
        </Section>

        <Section title="12. Changes and contact">
          <p>
            We may update these Terms. When we make a material change we will post the new date above and, where appropriate, tell you in the app or by email. Continued use after a change means you accept it.
            These Terms are governed by the laws of the place where Postoll&apos;s operator is established, and any dispute will be handled by the courts there, unless your local consumer law says otherwise.
          </p>
          <p>
            Questions about these Terms: <a className={ext} href={`mailto:${CONTACT}`}>{CONTACT}</a>.
          </p>
        </Section>
      </main>
    </div>
  );
}
