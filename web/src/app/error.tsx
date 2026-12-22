"use client";
import Link from "next/link";
import { AppNav, AppShell } from "@/components/app-nav";
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <>
      <AppNav />
      <AppShell>
        <main className="app-page">
          <div className="empty-state" role="alert">
            <h1>Something didn’t load</h1>
            <p className="mt-4">
              We couldn’t load this page. Your saved work is still available.
              Try again in a moment.
            </p>
            <div className="flex justify-center gap-3">
              <button className="btn-primary" onClick={reset}>
                Try again
              </button>
              <Link href="/work" className="btn-secondary">
                Back to My Work
              </Link>
            </div>
          </div>
        </main>
      </AppShell>
    </>
  );
}
