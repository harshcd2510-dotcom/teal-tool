import Link from "next/link";
import { AppNav, AppShell } from "@/components/app-nav";
export default function NotFound() {
  return (
    <>
      <AppNav />
      <AppShell>
        <main className="app-page">
          <div className="empty-state">
            <h1>This page isn’t available</h1>
            <p className="mt-4">
              It may have moved, or you may need to sign in to view it.
            </p>
            <Link href="/" className="btn-primary">
              Go Home →
            </Link>
          </div>
        </main>
      </AppShell>
    </>
  );
}
