// Re-mounts on every navigation, giving a short fade between pages.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-fade">{children}</div>;
}
