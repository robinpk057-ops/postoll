export default function Loading() {
  return (
    <div
      className="flex min-h-screen items-center justify-center"
      style={{ background: "var(--background)" }}
      role="status"
      aria-label="Loading"
    >
      <div className="flex flex-col items-center gap-4">
        <span
          className="flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl text-xl font-black text-white"
          style={{ background: "linear-gradient(135deg, #7C5CFF 0%, #EC4899 100%)" }}
        >
          P
        </span>
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-violet-400" />
        </div>
      </div>
    </div>
  );
}
