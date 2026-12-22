import type { Metadata } from "next";
import { AppNav, AppShell } from "@/components/app-nav";
import { PasteScript } from "@/components/film/paste-script";

export const metadata: Metadata = { title: "Teleprompter · Teal Tool" };

/** The teleprompter on its own: paste any script, no AI and no account needed. */
export default function TeleprompterPage() {
  return (
    <>
      <AppNav current="teleprompter" />
      <AppShell>
        <main className="app-page">
          <header className="page-heading">
            <h1>Teleprompter</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Paste your own script. It stays in this browser. Start a new part with a line that begins with
              <code> # </code>, or just leave a blank line between paragraphs.
            </p>
          </header>
          <PasteScript />
        </main>
      </AppShell>
    </>
  );
}
