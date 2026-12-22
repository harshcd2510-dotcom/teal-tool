import { eq } from "drizzle-orm";
import Link from "next/link";
import { auth } from "@/auth";
import type { ContextRecentPick } from "@/lib/reference-library/context-chip";
import { getContextRecent, getTipsSeen } from "@/lib/settings/creator-settings";
import { showHomeHowItWorks, type TipId } from "@/lib/help/tips";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";
import { AppNav, AppShell } from "@/components/app-nav";
import { DeskComposer } from "@/components/desk-composer";
import { HomeSuggestions } from "@/components/home-suggestions";
import { ChannelDoctorCard } from "@/components/channel-doctor-card";
import { VideoList } from "@/components/video-list";
import { SetupPanel } from "@/components/setup-card";
import {
  pickHomeModules,
  homeRecommendationsVisibleInModules,
} from "@/lib/home/modules";
import { getDb, schema } from "@/lib/db";
import { canonicalWatchUrl, listLibrary, saveReference } from "@/lib/reference-library";
import { parseLibraryPrefill } from "@/lib/reference-library/attach";
import { myChannelPublicTitle } from "@/lib/reference-library/public-profile";
import { prepareMyChannels } from "@/lib/reference-library/my-channels";
import type { LibraryAspect } from "@/lib/reference-library/types";
import { identityEngine } from "@/lib/engines/identity";
import { getIdentitySettings, listIdentityFields } from "@/lib/identity/store";
import { listHomeRecommendations } from "@/lib/intelligence/home";
import { eventsForRecommendationsShown } from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import { HOME_VIDEO_LIMIT, listUserVideos } from "@/lib/videos/list";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";
import { paywallOn, planAccessForUser } from "@/lib/metering/plan";
import { bestOffer } from "@/lib/llm/best";
import { produceBestSize } from "@/lib/videos/engine-context";
import type { BestOffer } from "@/lib/llm/route-table";
import { channelHasYouTube } from "@/lib/youtube/connection";
import {
  connectYouTube,
  ensureChannelIngest,
  signInWithGoogle,
} from "./actions";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ desk?: string; ref?: string; collection?: string; like?: string }>;
}) {
  const session = await auth();
  const { desk: deskParam, ...prefillParams } = await searchParams;
  const limitMessage =
    deskParam === "limit" && session?.user?.id && process.env.DATABASE_URL
      ? await produceBlockedMessage(session.user.id)
      : null;
  // Paywall (production without a plan): point at Settings → Billing before any run is refused.
  const needsPlan =
    paywallOn() && session?.user?.id && process.env.DATABASE_URL ? !(await planAccessForUser(session.user.id)) : false;
  let channel: typeof schema.channels.$inferSelect | null = null;
  let videos: Awaited<ReturnType<typeof listUserVideos>> = [];
  let identityReady = false;
  let identitySteps: Array<{ label: string; done: boolean }> = [];
  let identityOn = true;
  let produceBest: BestOffer | null = null;
  let libraryEmpty = true;
  let suggestions: Awaited<ReturnType<typeof listHomeRecommendations>> = [];
  let libraryCollections: Array<{ id: string; name: string; role: string | null }> = [];
  let libraryItems: Array<{
    id: string;
    kind: string;
    title: string;
    collectionIds: string[];
  }> = [];
  let initialLibrary: { itemId: string; aspects: LibraryAspect[] } | null = null;
  let publicChannelTitle: string | null = null;
  let contextRecent: ContextRecentPick[] = [];
  let tipsSeen: TipId[] = [];

  if (session?.user?.id && process.env.DATABASE_URL) {
    const db = getDb();
    const [found] = await db
      .select()
      .from(schema.channels)
      .where(eq(schema.channels.userId, session.user.id))
      .limit(1);
    channel = found ?? null;
    if (!channel) {
      await ensureChannelIngest();
      publicChannelTitle = await myChannelPublicTitle(db, session.user.id);
    }
    // The context chip defaults to My channels, so make sure it exists (and holds the connected channel).
    await prepareMyChannels(db, session.user.id).catch(() => undefined);
    const [library, recent, seen] = await Promise.all([
      listLibrary(db, session.user.id),
      getContextRecent(session.user.id),
      getTipsSeen(session.user.id).catch(() => []),
    ]);
    contextRecent = recent;
    tipsSeen = seen;
    // An empty My channels (created above) does not make the Library non-empty.
    libraryEmpty = library.items.length === 0 && library.collections.every((row) => row.role === "my_channels");
    libraryCollections = library.collections.map((row) => ({ id: row.id, name: row.name, role: row.role }));
    const titleFor = (row: (typeof library.items)[number]) =>
      row.title || (row.youtubeId ? library.publicByYoutubeId[row.youtubeId]?.title : null) || row.url || row.kind;
    libraryItems = library.items.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: titleFor(row),
      collectionIds: row.collectionIds,
    }));
    // Library "… like this" → pin the video (idempotent) and pre-pick it with that aspect.
    const prefill = parseLibraryPrefill(prefillParams, libraryCollections.map((c) => c.id));
    if (prefill) {
      const pin = await saveReference(db, session.user.id, {
        kind: "video",
        url: canonicalWatchUrl(prefill.youtubeId),
        collectionId: prefill.collectionId,
        selected: true,
      });
      initialLibrary = { itemId: pin.id, aspects: [prefill.aspect] };
      libraryItems = [
        ...libraryItems.filter((row) => row.id !== pin.id),
        {
          id: pin.id,
          kind: "video",
          title: pin.title || library.publicByYoutubeId[prefill.youtubeId]?.title || "Pinned video",
          collectionIds: pin.collectionIds,
        },
      ];
    }
    const refs = await db
      .select()
      .from(schema.identityRefs)
      .where(eq(schema.identityRefs.userId, session.user.id));
    const identity = identityEngine({
      refs: refs.map((ref) => ({ kind: ref.kind, r2Key: ref.r2Key })),
    });
    identityReady = identity.ready;
    if (!identityReady) {
      const fields = await listIdentityFields(session.user.id).catch(() => []);
      const has = (cards: string[]) => fields.some((field) => cards.includes(field.card));
      identitySteps = [
        { label: "Who you are", done: has(["creator"]) },
        { label: "Your channel", done: has(["channel"]) },
        { label: "Your style", done: has(["creative_thumb", "creative_script", "creative_voice"]) },
        { label: `Face photos ${Math.min(refs.length, 3)}/3`, done: refs.length >= 3 },
      ];
    }
    identityOn = (await getIdentitySettings(session.user.id)).globalOn;
    produceBest = await produceBestSize(session.user.id)
      .then((size) => bestOffer(session.user.id, size))
      .catch(() => null);
    videos = await listUserVideos(session.user.id, { limit: HOME_VIDEO_LIMIT });
    if (channel) {
      suggestions = await listHomeRecommendations(channel.id);
    } else {
      suggestions = await listHomeRecommendations(null);
    }
  } else {
    suggestions = await listHomeRecommendations(null);
  }

  const rescueItems = suggestions.filter((item) => item.kind === "rescue");
  const insightItems = suggestions.filter(
    (item) => item.kind !== "craft" && item.kind !== "rescue",
  );
  const modules = pickHomeModules({
    signedIn: Boolean(session?.user),
    hasChannel: channelHasYouTube(channel),
    identityReady,
    libraryEmpty,
    hasRescue: rescueItems.length > 0,
    hasGroundedInsights: insightItems.length > 0,
    hasRecentVideos: videos.length > 0,
    connectOffered: youtubeConnectOffered(),
  });
  const show = (id: (typeof modules)[number]) => modules.includes(id);

  if (session?.user?.id && channel) {
    const visible = homeRecommendationsVisibleInModules(suggestions, modules);
    await persistTealChoiceEventsQuietly(
      eventsForRecommendationsShown({
        recs: visible.map((rec) => ({
          kind: rec.kind,
          title: rec.title,
          claimIds: rec.claimIds,
          youtubeVideoId: rec.youtubeVideoId,
        })),
      }),
      { userId: session.user.id, channelId: channel.id },
    );
  }

  return (
    <>
      <AppNav current="home" />
      <AppShell>
        <main className="app-page home-page space-y-6">
          <div className="home-topline">
            <span />
            {session?.user ? (
              <Link href="/account" className="account-chip">
                <span className="account-avatar" aria-hidden="true">
                  {session.user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={session.user.image} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    initials(session.user.name ?? session.user.email ?? "")
                  )}
                </span>
                {firstName(session.user.name) ?? "Account"}
              </Link>
            ) : (
              <form action={signInWithGoogle}>
                <button className="btn-secondary btn-sm">Sign in</button>
              </form>
            )}
          </div>
          {needsPlan ? (
            <p className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber-subtle)] px-4 py-3 text-xs font-semibold text-[var(--accent-amber)] animate-in fade-in">
              AI features are turned off on this install.
            </p>
          ) : limitMessage ? (
            <p className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber-subtle)] px-4 py-3 text-xs font-semibold text-[var(--accent-amber)] animate-in fade-in">
              {limitMessage}
            </p>
          ) : deskParam === "need-input" ? (
            <p className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red-subtle)] px-4 py-3 text-xs font-semibold text-[var(--accent-red)] animate-in fade-in">
              Add a sentence or a URL to produce a Video.
            </p>
          ) : deskParam === "syncing" ? (
            <p className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber-subtle)] px-4 py-3 text-xs font-semibold text-[var(--accent-amber)] animate-in fade-in">
              Setting up your channel. You can start now.
            </p>
          ) : deskParam === "context-error" ? (
            <p className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red-subtle)] px-4 py-3 text-xs font-semibold text-[var(--accent-red)] animate-in fade-in">
              Couldn’t read those files. Try text, PDF, image, or captions.
            </p>
          ) : deskParam === "deleted" && !session?.user ? (
            <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-4 py-3 text-xs font-semibold text-[var(--text-secondary)] animate-in fade-in">
              Your account and data were deleted.
            </p>
          ) : deskParam === "error" ? (
            <p className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red-subtle)] px-4 py-3 text-xs font-semibold text-[var(--accent-red)] animate-in fade-in">
              Something went wrong. Try again in a moment.
            </p>
          ) : null}

          <div>
            <DeskComposer
              signedIn={Boolean(session?.user)}
              identityOn={identityOn}
              libraryCollections={libraryCollections}
              best={produceBest}
              libraryItems={libraryItems}
              initialLibrary={initialLibrary}
              contextRecent={contextRecent}
              howItWorks={
                showHomeHowItWorks({ signedIn: Boolean(session?.user), seen: tipsSeen, videoCount: videos.length })
                  ? { dismissible: Boolean(session?.user) }
                  : null
              }
            />
          </div>

          <SetupPanel
            tasks={[
              // The Channel Doctor card already asks to connect; one Connect YouTube button per page.
              ...(show("connect-youtube") && !show("channel-doctor")
                ? [
                    {
                      id: "youtube" as const,
                      title: "Connect YouTube",
                      body: "Your real numbers inside every video and every Channel Doctor answer. Read-only.",
                      cta: "Connect",
                      action: connectYouTube,
                    },
                  ]
                : []),
              ...(show("finish-identity")
                ? [
                    {
                      id: "identity" as const,
                      title: "Make it sound like you",
                      body: "Tell Teal who you are once. Scripts, titles and thumbnails start from it.",
                      cta: identitySteps.some((step) => step.done) ? "Keep going" : "Set up Identity",
                      href: "/identity",
                      steps: identitySteps,
                    },
                  ]
                : []),
              ...(show("library-onboarding")
                ? [
                    {
                      id: "library" as const,
                      title: "Collect channels you learn from",
                      body: "Save creators you admire. Teal studies what works for them when you make yours.",
                      cta: "Start a collection",
                      href: "/library",
                    },
                  ]
                : []),
            ]}
          />

          {show("rescue") ? <HomeSuggestions items={rescueItems} /> : null}


          {show("channel-doctor") ? (
            <ChannelDoctorCard hasChannel={channelHasYouTube(channel)} publicChannelTitle={publicChannelTitle} />
          ) : null}

          {show("recent-videos") ? (
            <section className="space-y-6">
              <div className="flex items-end justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                <h2 className="text-lg font-bold">
                  Recent videos
                </h2>
                <Link
                  href="/work?type=videos"
                  className="link-quiet"
                >
                  See all →
                </Link>
              </div>
              <VideoList items={videos} density="home" />
            </section>
          ) : null}


          {show("insights") ? <HomeSuggestions items={insightItems} /> : null}
        </main>
      </AppShell>
    </>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}

function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first || null;
}
