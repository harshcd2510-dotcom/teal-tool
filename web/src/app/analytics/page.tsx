import { eq } from "drizzle-orm";
import { channelHasYouTube } from "@/lib/youtube/connection";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { ChannelDoctorCard } from "@/components/channel-doctor-card";
import { CheckReachFiles } from "@/components/check-reach-files";
import { InsightCard } from "@/components/insight-card";
import { loadDoctorSurface } from "@/lib/channel-doctor/context";
import { listDoctorThreads } from "@/lib/channel-doctor/store";
import { labOptions, modelLabEnabled, readLabChoice } from "@/lib/llm/model-lab";
import { bestOffer } from "@/lib/llm/best";
import { getDb, schema } from "@/lib/db";
import { loadVerifiedLessons } from "@/lib/brain/lessons";
import {
  buildChannelInsights,
  insightsNeedMoreVideos,
} from "@/lib/insights/channel-insights";
import { summarizeReach } from "@/lib/youtube/reach";
import { loadContextChipOptions } from "@/lib/reference-library/context-pack";

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; chat?: string; view?: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return (
      <>
        <AppNav current="analytics" />
        <AppShell>
          <main className="app-page space-y-8">
            <header>
              <h1>Insights <small className="text-sm font-normal text-[var(--text-secondary)]">experimental · needs a Google connection</small></h1>
              <p className="page-sub">What’s working, and what to try next.</p>
            </header>
            <SignInPrompt
              title="Your Insights"
              body={
                youtubeConnectOffered()
                  ? "Sign in with Google and connect YouTube to see what's working on your channel."
                  : "Sign in with Google to see what's working on your channel."
              }
            />
          </main>
        </AppShell>
      </>
    );
  }

  if (!process.env.DATABASE_URL) redirect("/");

  const { q: askParam, chat: chatParam, view: viewParam } = await searchParams;
  const doctorPrompt = typeof askParam === "string" ? askParam.trim().slice(0, 2000) : "";
  // A question from elsewhere (?q=) always opens a new chat; ?chat=<id> reopens one; else the latest.
  const chatId = typeof chatParam === "string" ? chatParam.slice(0, 64) : undefined;
  const doctorThreadId = doctorPrompt || chatId === "new" ? null : chatId;

  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);

  const [catalog, reachRows, lessons, doctorSurface, doctorThreads, doctorBest, contextOptions] = await Promise.all([
    channel
      ? db
          .select({
            youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
            title: schema.youtubeVideos.title,
            catalogKind: schema.youtubeVideos.catalogKind,
            durationS: schema.youtubeVideos.durationS,
            privacyStatus: schema.youtubeVideos.privacyStatus,
            viewCount: schema.youtubeVideos.viewCount,
            avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
            publishedAt: schema.youtubeVideos.publishedAt,
          })
          .from(schema.youtubeVideos)
          .where(eq(schema.youtubeVideos.channelId, channel.id))
      : [],
    channel
      ? db
          .select({
            impressions: schema.reachDaily.impressions,
            impressionsCtr: schema.reachDaily.impressionsCtr,
            trafficSourceType: schema.reachDaily.trafficSourceType,
          })
          .from(schema.reachDaily)
          .where(eq(schema.reachDaily.channelId, channel.id))
      : [],
    channel ? loadVerifiedLessons(channel.id) : [],
    loadDoctorSurface(userId, { memoryOn: true, threadId: doctorThreadId }),
    listDoctorThreads({ userId, channelId: channel?.id ?? null, limit: 100 }),
    channel ? bestOffer(userId, "main").catch(() => null) : null,
    loadContextChipOptions(db, userId),
  ]);

  const insights = channel
    ? buildChannelInsights({
        catalog,
        reach: summarizeReach(reachRows),
        lessons,
        learnFromNonPublic: channel.learnFromNonPublic,
      })
    : [];
  const thin = insightsNeedMoreVideos(catalog);
  const reachPending = Boolean(channel) && reachRows.length === 0 && !channel?.reachReadyAt;

  return (
    <>
      <AppNav current="analytics" />
      <AppShell>
        <main className="app-page space-y-8">
          <header>
            <h1>Insights <small className="text-sm font-normal text-[var(--text-secondary)]">experimental · needs a Google connection</small></h1>
            <p className="page-sub">What’s working, and what to try next.</p>
          </header>

          <ChannelDoctorCard
            hasChannel={channelHasYouTube(channel)}
            placement="analytics"
            messages={doctorSurface.messages}
            threadId={doctorSurface.threadId}
            threads={doctorThreads}
            initialPrompt={doctorPrompt}
            startFull={viewParam === "full"}
            lab={modelLabEnabled() ? { options: labOptions(), current: readLabChoice() } : null}
            best={doctorBest}
            publicChannelTitle={doctorSurface.publicChannelTitle}
            context={contextOptions}
          />

          {channel ? (
            <section className="space-y-4" aria-labelledby="insights-head">
              <div className="section-heading">
                <h2 id="insights-head">For your channel</h2>
                <span className="section-note">Raw numbers stay in YouTube Studio</span>
              </div>
              {insights.length > 0 ? (
                <ul className="insight-grid">
                  {insights.map((insight) => (
                    <InsightCard key={insight.id} insight={insight} />
                  ))}
                </ul>
              ) : (
                <div className="insight-empty">
                  <p className="font-bold">{thin ? "Not enough videos to read yet" : "Nothing urgent"}</p>
                  <p>
                    {thin
                      ? "Teal starts spotting patterns after about 5 public videos."
                      : "Your channel looks steady. New readings appear as videos come in."}
                  </p>
                </div>
              )}
              {reachPending ? (
                <div className="insight-empty">
                  <p className="font-bold">Click-through data is on its way</p>
                  <CheckReachFiles />
                </div>
              ) : null}
            </section>
          ) : null}
        </main>
      </AppShell>
    </>
  );
}
