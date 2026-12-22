import { auth } from "@/auth";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { CollectionGrid } from "@/components/library/collection-grid";
import { NewCollectionButton } from "@/components/library/new-collection-form";
import { getDb } from "@/lib/db";
import { loadCollectionsHome } from "@/lib/reference-library/load-collection";
import { prepareMyChannels as prepareMyChannelsFor } from "@/lib/reference-library/my-channels";
import { safeErrorDetail } from "@/lib/log/safe-error";

/** My channels always exists (new connects add their channel in the channel-connected job). Never blocks the page. */
async function prepareMyChannels(userId: string) {
  try {
    await prepareMyChannelsFor(getDb(), userId);
  } catch (error) {
    console.error("Could not prepare My channels", safeErrorDetail(error));
  }
}

export default async function LibraryPage() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return (
      <>
        <AppNav current="library" />
        <AppShell>
          <main className="app-page space-y-8">
            <header>
              <h1>Library</h1>
              <p className="page-sub">Channels you learn from, and what’s breaking out.</p>
            </header>
            <SignInPrompt
              title="Your Library"
              body="Sign in with Google to track channels, collect references, and ask Teal about them."
            />
          </main>
        </AppShell>
      </>
    );
  }

  if (process.env.DATABASE_URL) await prepareMyChannels(userId);
  const collections = process.env.DATABASE_URL ? await loadCollectionsHome(getDb(), userId) : [];

  return (
    <>
      <AppNav current="library" />
      <AppShell>
        <main className="app-page space-y-8">
          <header className="page-head">
            <div>
              <h1>Library</h1>
              <p className="page-sub">Channels you learn from, and what’s breaking out.</p>
            </div>
            {process.env.DATABASE_URL ? <NewCollectionButton /> : null}
          </header>
          {process.env.DATABASE_URL ? (
            <CollectionGrid collections={collections} />
          ) : (
            <p className="text-sm text-[var(--text-muted)]">Library needs a database connection.</p>
          )}
        </main>
      </AppShell>
    </>
  );
}
