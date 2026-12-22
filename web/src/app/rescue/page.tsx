import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { getDb, schema } from "@/lib/db";
import { recommendRescue } from "@/lib/intelligence/recommend";
import type { CatalogIntelligenceRow } from "@/lib/intelligence/types";
import {
  formatHold,
  formatPrivacy,
  formatPublishedAt,
  formatViews,
} from "@/lib/videos/rescue";
import { RescueSubmitButton } from "@/components/rescue-submit-button";
import { rescuePackage } from "./actions";

export default async function RescuePage() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return (
      <>
        <AppNav />
        <AppShell>
          <main className="app-page space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
              <div>
                <p className="text-xs font-bold text-[var(--accent-amber)]">
                  Published videos
                </p>
                <h1 className="mt-1 text-2xl md:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
                  Rescue
                </h1>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Review the title and thumbnail of a published video. Compare
                  fresh packaging directions using the evidence available.
                </p>
              </div>
            </div>
            <SignInPrompt
              title="Rescue a published video"
              body={
                youtubeConnectOffered()
                  ? "Sign in with Google and connect YouTube to review your published videos."
                  : "Sign in with Google to review your published videos."
              }
            />
          </main>
        </AppShell>
      </>
    );
  }

  if (!process.env.DATABASE_URL) redirect("/");

  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);

  const rows: CatalogIntelligenceRow[] = channel
    ? (
        await db
          .select({
            youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
            title: schema.youtubeVideos.title,
            catalogKind: schema.youtubeVideos.catalogKind,
            durationS: schema.youtubeVideos.durationS,
            privacyStatus: schema.youtubeVideos.privacyStatus,
            viewCount: schema.youtubeVideos.viewCount,
            avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
            publishedAt: schema.youtubeVideos.publishedAt,
            thumbUrl: schema.youtubeVideos.thumbUrl,
          })
          .from(schema.youtubeVideos)
          .where(eq(schema.youtubeVideos.channelId, channel.id))
      ).map((row) => ({
        youtubeVideoId: row.youtubeVideoId,
        title: row.title,
        catalogKind: row.catalogKind,
        durationS: row.durationS,
        privacyStatus: row.privacyStatus,
        viewCount: row.viewCount,
        avgViewPercentage: row.avgViewPercentage,
        publishedAt: row.publishedAt,
        thumbUrl: row.thumbUrl,
      }))
    : [];
  const recommended = recommendRescue(rows, undefined, { learnFromNonPublic: channel?.learnFromNonPublic });
  const recommendedIds = new Set(
    recommended.map((item) => item.youtubeVideoId),
  );
  const catalog = [...rows].sort(
    (a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
  );

  return (
    <>
      <AppNav />
      <AppShell>
        <main className="app-page space-y-8">
          <header className="rescue-hero">
            <span className="rescue-mark" aria-hidden="true">
              !
            </span>
            <div>
              <h1>Rescue</h1>
              <p>
                Give a published video a second chance at the click.
              </p>
            </div>
          </header>

          {catalog.length === 0 ? (
            <div className="empty-state">
              <h2>No published videos yet</h2>
              {youtubeConnectOffered() ? (
                <>
                  <p>
                    Connect YouTube and wait for your published videos to sync.
                  </p>
                  <Link href="/settings" className="btn-secondary inline-flex">
                    Review YouTube connection
                  </Link>
                </>
              ) : (
                <p>
                  Rescue reads your private click data, which Teal can’t see yet. It opens here when that’s ready.
                </p>
              )}
            </div>
          ) : (
            <>
              <section className="space-y-4">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
                  <h2 className="page-eyebrow">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent-amber)] animate-pulse"></span>
                    Worth a closer look
                  </h2>
                  <span className="text-xs text-[var(--text-dim)]">
                    Peer retention &gt; views
                  </span>
                </div>
                {recommended.length === 0 ? (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-6 text-xs text-[var(--text-secondary)] space-y-1">
                    <p className="font-bold text-[var(--text-primary)]">
                      No peer lag detected
                    </p>
                    <p>
                      Not enough same-format peer lag to warrant an automated
                      Rescue flag. You may still manually trigger any video
                      below.
                    </p>
                  </div>
                ) : (
                  <ul className="grid gap-4">
                    {recommended.map((item) => {
                      const video = catalog.find(
                        (row) => row.youtubeVideoId === item.youtubeVideoId,
                      );
                      if (!video) return null;
                      return (
                        <RescueRow
                          key={item.youtubeVideoId}
                          video={video}
                          evidence={item.evidence}
                        />
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="space-y-4 pt-4">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
                  <h2 className="text-sm font-bold text-[var(--text-muted)]">
                    Choose a published video
                  </h2>
                  <span className="text-xs text-[var(--text-dim)]">
                    Newest first
                  </span>
                </div>
                <ul className="grid gap-3">
                  {catalog
                    .filter(
                      (video) => !recommendedIds.has(video.youtubeVideoId),
                    )
                    .map((video) => (
                      <RescueRow key={video.youtubeVideoId} video={video} />
                    ))}
                </ul>
              </section>
            </>
          )}
        </main>
      </AppShell>
    </>
  );
}

function RescueRow({
  video,
  evidence,
}: {
  video: CatalogIntelligenceRow;
  evidence?: string[];
}) {
  const published = formatPublishedAt(video.publishedAt);
  const hold = formatHold(video.avgViewPercentage);
  const views = formatViews(video.viewCount);
  const meta = [
    published,
    hold,
    views,
    formatPrivacy(video.privacyStatus),
  ].filter(Boolean);
  return (
    <li className="flex flex-col sm:flex-row gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 text-xs shadow-xs">
      {video.thumbUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={video.thumbUrl}
          alt=""
          className="h-24 w-40 shrink-0 rounded-xl object-cover bg-[var(--bg-surface-sunken)] border border-[var(--border-subtle)]"
        />
      ) : (
        <div className="h-24 w-40 shrink-0 rounded-xl bg-[var(--bg-surface-sunken)] border border-[var(--border-subtle)]" />
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-bold text-[var(--text-primary)] text-sm leading-snug">
          {video.title}
        </p>
        <p className="text-xs text-[var(--text-muted)]">{meta.join(" · ")}</p>
        {evidence && evidence.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-0.5">
            {evidence.map((ev) => (
              <span
                key={ev}
                className="rounded-lg bg-[var(--accent-amber-subtle)] px-2 py-0.5 border border-[var(--accent-amber)]/30 text-xs text-[var(--accent-amber)]"
              >
                {ev}
              </span>
            ))}
          </div>
        ) : null}
        <div className="pt-2">
          <form action={rescuePackage}>
            <input
              type="hidden"
              name="youtubeVideoId"
              value={video.youtubeVideoId}
            />
            <RescueSubmitButton />
          </form>
        </div>
      </div>
    </li>
  );
}
