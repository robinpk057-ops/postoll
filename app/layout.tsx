import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { RoboAssistant } from "@/components/RoboAssistant";
import AppFrame from "./AppFrame";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
  display: "swap",
});

const SITE_DESCRIPTION =
  "Postoll is an AI tool that creates social media posts and videos and publishes them to Instagram, Facebook, YouTube, LinkedIn and TikTok on a schedule.";

export const metadata: Metadata = {
  metadataBase: new URL("https://postoll.com"),
  title: {
    default: "Postoll — AI Social Media Studio & Automated Scheduler",
    template: "%s | Postoll",
  },
  description: SITE_DESCRIPTION,
  applicationName: "Postoll",
  alternates: { canonical: "/" },
  openGraph: {
    siteName: "Postoll",
    type: "website",
    url: "https://postoll.com",
    title: "Postoll — AI Social Media Studio & Automated Scheduler",
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "Postoll — AI Social Media Studio & Automated Scheduler",
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={geistSans.variable} suppressHydrationWarning>
      <body>
        <AppFrame>{children}</AppFrame>
        <RoboAssistant />
      </body>
    </html>
  );
}
