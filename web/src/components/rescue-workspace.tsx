import type { ThumbBest } from "@/lib/renderers/thumb-defaults";
import type { BestOffer } from "@/lib/llm/route-table";
import Link from "next/link";
import { AskPanel } from "@/components/ask-panel";
import { PackageCard as SharedPackageCard } from "@/components/package-card";
import { IdentityChip } from "@/components/identity-chip";
import { CopyButton } from "@/components/video-workspace-client";
import { schema } from "@/lib/db";
import { llmConfigured } from "@/lib/llm";
import { rescueStudioUrl } from "@/lib/videos/rescue-contract";
import {
  formatHold,
  formatPrivacy,
  formatPublishedAt,
  formatViews,
  type RescueCatalogRow,
} from "@/lib/videos/rescue";
import {
  actorCopy,
  formatInterventionAt,
  interventionTimelineCopy,
} from "@/lib/videos/results-copy";
import { formatImpressions, formatStoredCtr } from "@/lib/youtube/reach";
import { packageThumbView } from "@/lib/videos/package-thumb";

type VideoRow = typeof schema.videos.$inferSelect;
type PackageRow = typeof schema.packages.$inferSelect;
type InterventionRow = typeof schema.interventions.$inferSelect;

type RescueReach = {
  impressions: number;
  browseCtr: number | null;
  searchCtr: number | null;
};

export function RescueWorkspace(props: {
  video: VideoRow & { kind: "rescue" };
  packages: PackageRow[];
  interventions: InterventionRow[];
  catalog: RescueCatalogRow | null;
  chosen: PackageRow | null;
  reach: RescueReach;
  identityReady: boolean;
  identityCount: number;
  packageThumbUrls: Record<string, string | null>;
  storageReady: boolean;
  thumbGenerationEnabled: boolean;
  thumbBest?: ThumbBest | null;
  askBest?: BestOffer | null;
}) {
  const sourceTitle = props.catalog?.title ?? props.video.topicInput;
  const recommended = props.packages.find((item) => item.recommended) ?? null;
  const studioUrl = props.video.youtubeVideoId
    ? rescueStudioUrl(props.video.youtubeVideoId)
    : null;

  return (
    <div className="workspace-page space-y-6">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-4">
        <Link
          href="/work"
          className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          ← My Work
        </Link>
        {studioUrl ? (
          <a
            href={studioUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-primary"
          >
            Open in YouTube Studio ↗
          </a>
        ) : null}
      </div>

      <div className="workspace-grid">
        <div className="min-w-0 space-y-6">
          <div className="min-w-0 space-y-2">
            <p className="page-eyebrow">Rescue</p>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
              {sourceTitle}
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              New packaging, backed by your numbers.
            </p>
          </div>

          <div className="grid gap-6">
            <SourceFacts
              catalog={props.catalog}
              reach={props.reach}
              video={props.video}
            />
            <RecommendationSummary
              recommended={recommended}
              chosen={props.chosen}
            />
          </div>

          <section className="space-y-4 pt-2">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  New title + thumbnail
                </h2>
              </div>
              <IdentityChip
                ready={props.identityReady}
                count={props.identityCount}
              />
            </div>

            {!props.storageReady ? (
              <p className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber-subtle)] px-4 py-2.5 text-xs text-[var(--accent-amber)] font-mono">
                Uploads are unavailable right now. Your packages are saved.
              </p>
            ) : null}

            {props.packages.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">
                Teal is still writing this Rescue. Refresh in a moment.
              </p>
            ) : null}

            <ul className="packaging-options">
              {props.packages.map((item) => (
                <PackageCard
                  key={item.id}
                  videoId={props.video.id}
                  item={item}
                  chosen={props.chosen?.id === item.id}
                  packageThumbUrl={props.packageThumbUrls[item.id] ?? null}
                  identityReady={props.identityReady}
                  storageReady={props.storageReady}
                  thumbGenerationEnabled={props.thumbGenerationEnabled}
                  bestCreditsLeft={props.thumbBest?.creditsLeft ?? null}
                  bestPrice={props.thumbBest?.price}
                />
              ))}
            </ul>
          </section>

          <InterventionTimeline interventions={props.interventions} />
        </div>
        <div className="ask-column">
          <AskPanel
            videoId={props.video.id}
            llmReady={llmConfigured()}
            currentTab="rescue"
            videoKind="rescue"
            best={props.askBest}
          />
        </div>
      </div>
    </div>
  );
}

function SourceFacts({
  catalog,
  reach,
  video,
}: {
  catalog: RescueCatalogRow | null;
  reach: RescueReach;
  video: VideoRow & { kind: "rescue" };
}) {
  const sourceTitle = catalog?.title ?? video.topicInput;
  const facts = [
    formatViews(catalog?.viewCount ?? null),
    formatHold(catalog?.avgViewPercentage ?? null),
    reach.impressions > 0
      ? `${formatImpressions(reach.impressions)} impressions`
      : null,
    formatStoredCtr(reach.browseCtr)
      ? `Browse CTR ${formatStoredCtr(reach.browseCtr)}`
      : null,
    formatStoredCtr(reach.searchCtr)
      ? `Search CTR ${formatStoredCtr(reach.searchCtr)}`
      : null,
  ].filter((fact): fact is string => Boolean(fact));
  const metadata = [
    catalog ? formatPublishedAt(catalog.publishedAt) : null,
    catalog ? formatPrivacy(catalog.privacyStatus) : null,
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 space-y-3 text-xs shadow-xs">
      <h2 className="font-bold text-[var(--text-muted)]">
        Current Upload Performance
      </h2>
      <div className="flex flex-col sm:flex-row gap-4">
        {catalog?.thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={catalog.thumbUrl}
            alt=""
            className="h-24 w-40 shrink-0 rounded-xl object-cover bg-[var(--bg-surface-sunken)] border border-[var(--border-subtle)]"
          />
        ) : (
          <div className="h-24 w-40 shrink-0 rounded-xl bg-[var(--bg-surface-sunken)] border border-[var(--border-subtle)]" />
        )}
        <div className="min-w-0 space-y-1">
          <p className="font-bold text-[var(--text-primary)] leading-snug">
            {sourceTitle}
          </p>
          {metadata.length > 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              {metadata.join(" · ")}
            </p>
          ) : null}
          {video.youtubeVideoId ? (
            <p className="text-xs text-[var(--text-dim)]">
              {video.youtubeVideoId}
            </p>
          ) : null}
        </div>
      </div>
      {facts.length > 0 ? (
        <div className="flex flex-wrap gap-2 pt-1 text-xs text-[var(--accent-emerald)]">
          {facts.map((f) => (
            <span
              key={f}
              className="rounded-lg bg-[var(--bg-surface-2)] px-2.5 py-1 border border-[var(--border-subtle)]"
            >
              {f}
            </span>
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber-subtle)] px-3 py-2 text-xs text-[var(--accent-amber)] font-mono">
          YouTube numbers are syncing.
        </p>
      )}
    </section>
  );
}

function RecommendationSummary({
  recommended,
  chosen,
}: {
  recommended: PackageRow | null;
  chosen: PackageRow | null;
}) {
  return (
    <section className="recommendation-panel space-y-2 text-xs">
      <h2>Rescue recommendation</h2>
      <p className="text-lg font-bold text-[var(--text-primary)] leading-snug">
        {recommended?.title ?? "No package recommendation yet"}
      </p>
      <p className="text-[var(--text-secondary)] leading-relaxed">
        {recommended?.why ?? "The package engine did not return a direction."}
      </p>
      {chosen ? (
        <p className="pt-2 font-bold text-[var(--accent-emerald)]">
          ✓ Selected package: {chosen.title}
        </p>
      ) : (
        <p className="pt-2 text-[var(--text-muted)]">
          Pick one, then apply it in YouTube Studio.
        </p>
      )}
    </section>
  );
}

function PackageCard({
  videoId,
  item,
  chosen,
  packageThumbUrl,
  identityReady,
  storageReady,
  thumbGenerationEnabled,
  bestCreditsLeft,
  bestPrice,
}: {
  videoId: string;
  item: PackageRow;
  chosen: boolean;
  packageThumbUrl: string | null;
  identityReady: boolean;
  storageReady: boolean;
  thumbGenerationEnabled: boolean;
  bestCreditsLeft: number | null;
  bestPrice?: number;
}) {
  return (
    <SharedPackageCard
      videoId={videoId}
      packageId={item.id}
      slot={item.slot}
      job={item.job}
      title={item.title}
      why={item.why}
      recommended={Boolean(item.recommended)}
      chosen={chosen}
      hasFile={Boolean(item.thumbR2Key)}
      storageReady={storageReady}
      generationEnabled={thumbGenerationEnabled}
      bestCreditsLeft={bestCreditsLeft}
      bestPrice={bestPrice}
      view={packageThumbView({
        thumbUrl: packageThumbUrl,
        thumbR2Key: item.thumbR2Key,
        identityReady,
      })}
      extra={<CopyButton text={item.title} label="Copy title" />}
    />
  );
}

function InterventionTimeline({
  interventions,
}: {
  interventions: InterventionRow[];
}) {
  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 space-y-3 shadow-xs">
      <h2 className="text-xs font-bold text-[var(--text-muted)]">
        Packaging History
      </h2>
      {interventions.length === 0 ? (
        <p className="text-xs text-[var(--text-dim)] font-mono">
          No package interventions recorded yet.
        </p>
      ) : (
        <ol className="space-y-3 border-l-2 border-[var(--accent-teal)]/40 pl-4 text-xs">
          {interventions.map((item) => (
            <li key={item.id}>
              <p className="text-xs text-[var(--text-dim)]">
                {formatInterventionAt(item.at)} · {actorCopy(item.actor)}
              </p>
              <p className="mt-0.5 text-[var(--text-primary)]">
                {interventionTimelineCopy(item)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

