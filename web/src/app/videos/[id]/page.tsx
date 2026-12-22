import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { AppNav, AppShell } from "@/components/app-nav";
import { RescueWorkspace } from "@/components/rescue-workspace";
import { VideoWorkspace } from "@/components/video-workspace";
import { r2Configured } from "@/lib/r2";
import { creditBalance } from "@/lib/metering/credits";
import { bestThumbPrice, imageGenerationEnabled } from "@/lib/renderers/image-support";
import { resolveThumbFace } from "@/lib/identity/thumb-face-server";
import type { ThumbBest } from "@/lib/renderers/thumb-defaults";
import { thumbPreference } from "@/lib/videos/thumb-preference";
import { getProductionSettings, getTipsSeen } from "@/lib/settings/creator-settings";
import { parseAskDraftParam } from "@/lib/videos/ask-cross-stage";
import {
  parseFilmView,
  parseWorkspaceTab,
  statusCopy,
} from "@/lib/videos/format";
import { presignPackageThumbUrls } from "@/lib/videos/package-thumb";
import { isRescueWorkspace, loadVideoWorkspace } from "@/lib/videos/workspace";
import { bestOffer } from "@/lib/llm/best";
import { getDb } from "@/lib/db";
import { loadContextChipOptions } from "@/lib/reference-library/context-pack";

export default async function VideoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; view?: string; ask?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) notFound();
  const { id } = await params;
  const query = await searchParams;
  const data = await loadVideoWorkspace(session.user.id, id);
  if (!data) notFound();
  const userId = session.user.id;
  const production = await getProductionSettings(data.video.userId);
  const loadThumbBest = async (): Promise<ThumbBest | null> => {
    if (!imageGenerationEnabled()) return null;
    const [pref, credits, face] = await Promise.all([
      thumbPreference(userId),
      creditBalance(userId),
      resolveThumbFace(userId, id).catch(() => null),
    ]);
    // With the face in it, Best is the best photo model at its own price.
    const price = bestThumbPrice(Boolean(face));
    return price === null ? null : { creditsLeft: credits.spendable, ask: pref.ask, price };
  };
  const askBest = await bestOffer(session.user.id, "small").catch(() => null);
  const askContext = await loadContextChipOptions(getDb(), session.user.id);
  const tipsSeen = await getTipsSeen(userId).catch(() => null);

  if (isRescueWorkspace(data)) {
    const [packageThumbUrls, thumbBest] = await Promise.all([presignPackageThumbUrls(data.packages), loadThumbBest()]);
    return (
      <>
        <AppNav current="work" />
        <AppShell>
          <RescueWorkspace
            video={data.video}
            packages={data.packages}
            interventions={data.interventions}
            catalog={data.catalog}
            chosen={data.chosen}
            reach={data.reach}
            identityReady={data.identity.ready}
            identityCount={data.identityCount}
            packageThumbUrls={packageThumbUrls}
            storageReady={r2Configured()}
            thumbGenerationEnabled={imageGenerationEnabled()}
            thumbBest={thumbBest}
            askBest={askBest}
          />
        </AppShell>
      </>
    );
  }

  const tab = parseWorkspaceTab(
    query.tab ?? (data.video.youtubeVideoId ? "results" : undefined),
  );
  const [packageThumbUrls, thumbBest] =
    tab === "thumbnail" ? await Promise.all([presignPackageThumbUrls(data.packages), loadThumbBest()]) : [{}, null];

  return (
    <>
      <AppNav current="work" />
      <AppShell>
        <VideoWorkspace
          video={data.video}
          packages={data.packages}
          sections={data.sections}
          broll={data.broll}
          interventions={data.interventions}
          lessons={data.lessons}
          catalog={data.catalog}
          publishCatalog={data.publishCatalog}
          chosen={data.chosen}
          tab={tab}
          view={parseFilmView(query.view)}
          statusLine={statusCopy(data.video.status)}
          identityReady={data.identity.ready}
          identityCount={data.identityCount}
          identityOverride={data.identityOverride}
          billing={data.billing}
          packageThumbUrls={packageThumbUrls}
          includePublishSources={production.includePublishSources}
          extraSeoTags={production.extraSeoTags}
          storageReady={r2Configured()}
          thumbGenerationEnabled={imageGenerationEnabled()}
          thumbBest={thumbBest}
          reach={data.reach}
          askDraft={parseAskDraftParam(query.ask)}
          askBest={askBest}
          askContext={askContext}
          showIntro={tipsSeen !== null && !tipsSeen.includes("video-intro")}
        />
      </AppShell>
    </>
  );
}
