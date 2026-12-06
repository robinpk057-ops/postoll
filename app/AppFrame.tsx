"use client";

import { usePathname } from "next/navigation";
import { ShellContext, ShellView } from "./AppShell";

// Signed-in app areas that share the sidebar and header.
const APP_PREFIXES = [
  "/accounts",
  "/analytics",
  "/automatic-posting",
  "/calendar",
  "/content",
  "/create",
  "/history",
  "/settings",
  "/upgrade",
  "/workflows",
];

export default function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const inApp = APP_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  if (!inApp) return <>{children}</>;
  return (
    <ShellView>
      <ShellContext.Provider value={true}>{children}</ShellContext.Provider>
    </ShellView>
  );
}
