import Link from "next/link";

export default function NotFound() {
  return (
    <main
      className="flex min-h-screen items-center justify-center px-4"
      style={{ background: "var(--background)", color: "var(--foreground)" }}
    >
      <div className="max-w-md text-center">
        <p className="text-6xl font-black text-violet-300">404</p>
        <h1 className="mt-3 text-2xl font-bold">We can&apos;t find that page</h1>
        <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
          The link may be old or mistyped.
        </p>
        <Link href="/" className="mt-6 inline-flex min-h-10 items-center rounded-xl bg-violet-500 px-5 text-sm font-semibold text-white hover:bg-violet-400">
          Back to Postoll
        </Link>
      </div>
    </main>
  );
}
