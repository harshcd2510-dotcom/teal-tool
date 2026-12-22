import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { CollectionHeader } from "@/components/library/collection-header";
import { CollectionViews } from "@/components/library/collection-views";
import { getDb } from "@/lib/db";
import { loadCollectionPage } from "@/lib/reference-library/load-collection";

export default async function CollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ collectionId: string }>;
  searchParams: Promise<{ made?: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;
  const { collectionId } = await params;
  const { made } = await searchParams;
  if (!userId || !process.env.DATABASE_URL) {
    return (
      <>
        <AppNav current="library" />
        <AppShell>
          <main className="app-page">
            <SignInPrompt
              title="Your Library"
              body="Sign in with Google to track channels and see what's breaking out."
            />
          </main>
        </AppShell>
      </>
    );
  }
  const data = await loadCollectionPage(getDb(), userId, collectionId);
  if (!data) notFound();
  return (
    <>
      <AppNav current="library" />
      <AppShell>
        <main className="app-page space-y-6">
          <CollectionHeader
            collection={data.collection}
            avatars={data.view.channels
              .map((channel) => channel.thumbUrl)
              .filter((url): url is string => Boolean(url))
              .slice(0, 6)}
            dataConnected={data.dataConnected}
            stats={{
              channels: data.view.channels.length,
              videos: data.view.videos.length,
              breakouts: data.view.breakouts.length,
            }}
          />
          {made === "error" ? (
            <p className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red-subtle)] px-4 py-3 text-sm font-semibold text-[var(--accent-red)]">
              Couldn&apos;t start that video. Try again in a moment.
            </p>
          ) : null}
          <CollectionViews
            collectionId={data.collection.id}
            collectionName={data.collection.name}
            view={data.view}
            suggestions={{
              channels: data.suggestions.channels,
              generatedAt: data.suggestions.generatedAt?.toISOString() ?? null,
            }}
            dataConnected={data.dataConnected}
            now={new Date().toISOString()}
            isMyChannels={data.collection.role === "my_channels"}
          />
        </main>
      </AppShell>
    </>
  );
}
