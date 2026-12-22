import { AppNav, AppShell } from "@/components/app-nav";
export default function Loading() {
  return (
    <>
      <AppNav />
      <AppShell>
        <main
          className="app-page space-y-8"
          aria-busy="true"
          aria-label="Loading page"
        >
          <span className="sr-only">Loading your workspace…</span>
          <div className="skeleton h-8 w-52" />
          <div className="skeleton h-4 w-72 max-w-full" />
          <div className="skeleton h-60 w-full" />
          <div className="grid grid-cols-2 gap-6">
            <div className="skeleton h-32" />
            <div className="skeleton h-32" />
          </div>
        </main>
      </AppShell>
    </>
  );
}
