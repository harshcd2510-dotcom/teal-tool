import type { BestOffer } from "@/lib/llm/route-table";
import type { ReactNode } from "react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import Link from "next/link";
import { ScriptEditor } from "@/components/script-editor";
import {
  markMomentFilmed,
  approveVideoLikeness,
  openFilmMode,
  setBestThumbDefault,
} from "@/app/videos/actions";
import { toggleSectionLock } from "@/app/videos/ask-actions";
import { AskPanel } from "@/components/ask-panel";
import { VideoIntro } from "@/components/help/first-run";
import { Tip } from "@/components/help/tip";
import { WORKSPACE_HELP } from "@/lib/help/copy";
import { ThumbCard } from "@/components/thumb-card";
import { IdentityChip } from "@/components/identity-chip";
import {
  ProduceStageCanvas,
  ProduceStageNav,
} from "@/components/produce-stage-nav";
import {
  CopyButton,
  GenerateBrollButton,
} from "@/components/video-workspace-client";
import type { BillingSnapshot } from "@/lib/usage/broll-generations";
import { schema } from "@/lib/db";
import { publishNeedsLikenessApproval } from "@/lib/engines/identity";
import { llmConfigured } from "@/lib/llm";
import type {
  EditPlan,
  KitPack,
  ResearchPack,
} from "@/lib/videos/production-package";
import { LENGTH_PRESETS } from "@/lib/videos/production-package";
import { contextAttachmentStatus } from "@/lib/videos/context-attachment-copy";
import {
  formatEst,
  type FilmView,
  type WorkspaceTab,
} from "@/lib/videos/format";
import { kitDeckCopy, oneLinePromise } from "@/lib/videos/package-builders";
import {
  hydrateProduceProgress,
  isAllStagesReady,
  libraryProduceCopy,
  producePublicView,
  stageReadyForAsk,
} from "@/lib/videos/produce-progress";
import { packageThumbView } from "@/lib/videos/package-thumb";
import type { ThumbBest } from "@/lib/renderers/thumb-defaults";
import {
  chaptersFromSections,
  cleanKitDescription,
  PUBLISH_TAGS_NOTE,
  publishDescription,
  type PublishCatalogRow,
} from "@/lib/videos/publish";
import {
  actorCopy,
  catalogStatLines,
  formatInterventionAt,
  interventionTimelineCopy,
  lessonAppliedCopy,
  lessonConfidenceCopy,
  lessonKindCopy,
  NO_LESSON_YET,
  resultsNarrative,
  type YoutubeCatalogFacts,
} from "@/lib/videos/results-copy";
import { formatImpressions, formatStoredCtr } from "@/lib/youtube/reach";
import type { ContextChipOptions } from "@/lib/reference-library/context-pack";

type PackageRow = typeof schema.packages.$inferSelect;
type SectionRow = typeof schema.sections.$inferSelect;
type MomentRow = typeof schema.brollMoments.$inferSelect;
type InterventionRow = typeof schema.interventions.$inferSelect;
type LessonRow = typeof schema.lessons.$inferSelect;
type VideoRow = typeof schema.videos.$inferSelect;

export function VideoWorkspace(props: {
  video: VideoRow;
  packages: PackageRow[];
  sections: SectionRow[];
  broll: MomentRow[];
  interventions: InterventionRow[];
  lessons: LessonRow[];
  catalog: YoutubeCatalogFacts | null;
  publishCatalog: PublishCatalogRow[];
  chosen: PackageRow | null;
  tab: WorkspaceTab;
  view: FilmView;
  statusLine: string;
  identityReady: boolean;
  identityCount: number;
  identityOverride: {
    global: "inherit" | "force_off" | "force_on";
    creator: "inherit" | "force_off" | "force_on";
    channel: "inherit" | "force_off" | "force_on";
    thumb: "inherit" | "force_off" | "force_on";
    script: "inherit" | "force_off" | "force_on";
    voice: "inherit" | "force_off" | "force_on";
  };
  billing: BillingSnapshot;
  packageThumbUrls: Record<string, string | null>;
  includePublishSources: boolean;
  extraSeoTags: boolean;
  storageReady: boolean;
  thumbGenerationEnabled: boolean;
  /** Premium credits for "Best · 4" and the one-time best-thumbnail question; null when not loaded. */
  thumbBest?: ThumbBest | null;
  reach: {
    impressions: number;
    browseCtr: number | null;
    searchCtr: number | null;
  };
  askDraft?: string;
  askBest?: BestOffer | null;
  /** Ask Teal's context chip options. */
  askContext?: ContextChipOptions | null;
  /** First Video this creator opens: show the five-step intro once. */
  showIntro?: boolean;
}) {
  const title = props.chosen?.title ?? props.video.topicInput;
  const produceProgress = hydrateProduceProgress({
    produceProgressJson: props.video.produceProgressJson,
    status: props.video.status,
    researchJson: props.video.researchJson,
    kitJson: props.video.kitJson,
  });
  const produceView = producePublicView(produceProgress);
  const packReady = isAllStagesReady(produceProgress);
  const hrefFor = (tab: WorkspaceTab, view?: FilmView) => {
    const params = new URLSearchParams({ tab });
    if (tab === "script" && view) params.set("view", view);
    return `/videos/${props.video.id}?${params.toString()}`;
  };
  const research = (props.video.researchJson as ResearchPack | null) ?? null;
  const editPlan = (props.video.editPlanJson as EditPlan | null) ?? null;
  const kit = (props.video.kitJson as KitPack | null) ?? null;
  const contextAttachments =
    (props.video.contextJson as
      | import("@/lib/videos/production-package").ContextAttachment[]
      | null) ?? null;

  return (
    <div className="workspace-page space-y-6">
      <div className="ws-top">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "My Work", href: "/work" },
            { label: title.length > 48 ? `${title.slice(0, 47)}…` : title },
          ]}
        />
        <div className="ws-actions">
          {props.video.youtubeVideoId ? (
            <>
              <Link href={hrefFor("results")} className="btn-ghost">
                Performance
              </Link>
              <Link
                href="/analytics?q=Why+did+this+video+underperform%3F#channel-doctor"
                className="btn-ghost"
              >
                Ask Channel Doctor
              </Link>
            </>
          ) : null}
          <form action={openFilmMode}>
            <input type="hidden" name="videoId" value={props.video.id} />
            <input type="hidden" name="idx" value="0" />
            <Tip side="bottom" text={packReady ? WORKSPACE_HELP.teleprompter : WORKSPACE_HELP.teleprompterWaiting}>
            <button
              disabled={!packReady || props.sections.length === 0}
              className="ws-film-btn"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="6" width="13" height="12" rx="2" />
                <path d="M16 10l5-3v10l-5-3" />
              </svg>
              Teleprompter
            </button>
            </Tip>
          </form>
        </div>
      </div>

      <header className="ws-title">
        <h1>{title}</h1>
        {packReady ? null : (
          <span className="status-pill is-busy">{libraryProduceCopy(produceProgress)}</span>
        )}
      </header>

      {props.showIntro ? <VideoIntro /> : null}

      {/* 5-Stage Top Navigation Pipeline */}
      <ProduceStageNav
        videoId={props.video.id}
        tab={props.tab}
        view={props.view}
        initial={{
          videoId: props.video.id,
          status: props.video.status,
          ...produceView,
        }}
      />

      <div className="workspace-main">
        <section className="min-w-0">
          {props.tab === "research" ? (
            <ProduceStageCanvas
              videoId={props.video.id}
              stage="research"
              label="Research"
              status={produceProgress.stages.research.status}
              error={produceProgress.stages.research.error}
            >
              <ResearchPane
                research={research}
                topic={props.video.topicInput}
                contextAttachments={contextAttachments}
                hrefFor={hrefFor}
              />
            </ProduceStageCanvas>
          ) : null}
          {props.tab === "thumbnail" ? (
            <ProduceStageCanvas
              videoId={props.video.id}
              stage="thumbnail"
              label="Thumbnail"
              status={produceProgress.stages.thumbnail.status}
              error={produceProgress.stages.thumbnail.error}
            >
              <PackagePane
                videoId={props.video.id}
                packages={props.packages}
                portrait={
                  LENGTH_PRESETS.find(
                    (p) => p.key === props.video.targetLengthKey,
                  )?.format === "short"
                }
                identityReady={props.identityReady}
                identityCount={props.identityCount}
                packageThumbUrls={props.packageThumbUrls}
                storageReady={props.storageReady}
                thumbGenerationEnabled={props.thumbGenerationEnabled}
                thumbBest={props.thumbBest ?? null}
                nextHref={hrefFor("script")}
              />
            </ProduceStageCanvas>
          ) : null}
          {props.tab === "script" ? (
            <ProduceStageCanvas
              videoId={props.video.id}
              stage="script"
              label="Script"
              status={produceProgress.stages.script.status}
              error={produceProgress.stages.script.error}
            >
              <ScriptPane
                videoId={props.video.id}
                sections={props.sections}
                view={props.view}
                hrefFor={hrefFor}
              />
            </ProduceStageCanvas>
          ) : null}
          {props.tab === "edit" ? (
            <ProduceStageCanvas
              videoId={props.video.id}
              stage="edit"
              label="Edit"
              status={produceProgress.stages.edit.status}
              error={produceProgress.stages.edit.error}
            >
              <EditPane
                videoId={props.video.id}
                editPlan={editPlan}
                sections={props.sections}
                moments={props.broll}
              />
            </ProduceStageCanvas>
          ) : null}
          {props.tab === "kit" ? (
            <ProduceStageCanvas
              videoId={props.video.id}
              stage="kit"
              label="Kit"
              status={produceProgress.stages.kit.status}
              error={produceProgress.stages.kit.error}
            >
              <PublishPane
                video={props.video}
                chosen={props.chosen}
                packages={props.packages}
                sections={props.sections}
                includePublishSources={props.includePublishSources}
                extraSeoTags={props.extraSeoTags}
                kit={kit}
              />
            </ProduceStageCanvas>
          ) : null}
          {props.tab === "results" ? (
            <ResultsPane
              video={props.video}
              interventions={props.interventions}
              lessons={props.lessons}
              catalog={props.catalog}
              reach={props.reach}
            />
          ) : null}
        </section>

        <AskPanel
            videoId={props.video.id}
            llmReady={llmConfigured()}
            currentTab={props.tab}
            videoKind={props.video.kind === "rescue" ? "rescue" : "standard"}
            stageLocked={!stageReadyForAsk(produceProgress, props.tab, props.video.kind)}
            initialPrompt={props.askDraft ?? ""}
            best={props.askBest}
            context={props.askContext ?? null}
          />
      </div>
    </div>
  );
}

/* ========================================================================= */
/* 1. STAGE 1: RESEARCH MATERIALS TRAY                                       */
/* ========================================================================= */
function ResearchPane({
  research,
  topic,
  contextAttachments,
  hrefFor,
}: {
  research: ResearchPack | null;
  topic: string;
  contextAttachments:
    | import("@/lib/videos/production-package").ContextAttachment[]
    | null;
  hrefFor: (tab: WorkspaceTab) => string;
}) {
  const brief = research?.brief;
  const promise = brief?.promise?.trim() || oneLinePromise(topic);
  const facts = (research?.usefulMaterial ?? []).filter(
    // Older Research rows held placeholders; they are not findings.
    (item) =>
      item.source !== "Brief" &&
      !/^(Core promise:|PDF attached|Image attached|File attached|Caption file attached|Library \w+ “)/.test(item.content),
  );
  const summary = research?.summary ?? [];
  const keyPoints = research?.keyPoints ?? [];
  const questions = research?.viewerQuestions ?? [];
  const ideas = research?.ideasAndAngles ?? [];
  const refs = research?.relatedVideos ?? [];
  const sources = (research?.sources ?? []).filter((source) => source.url);
  const webCount = sources.length;
  const format = brief && brief.format !== "auto" ? `${brief.format === "short" ? "Short" : "Long-form"} · ${brief.length}` : null;
  return (
    <div className="stage research-stage">
      <StageHead
        title="Research"
        sub={webCount > 0 ? `Teal read ${webCount} source${webCount === 1 ? "" : "s"}. Your thumbnail and script are built from this.` : "Your thumbnail and script are built from this."}
      />
      {research?.origin?.tool === "research" ? (
        <p className="research-origin">
          Built from your research.{" "}
          <Link href={`/tools/research?session=${encodeURIComponent(research.origin.sessionId)}`}>Open the full research →</Link>
        </p>
      ) : null}

      <section className="research-brief" aria-label="Brief">
        <p className="research-kicker">The promise</p>
        <p className="research-promise">{promise}</p>
        {brief?.angle || brief?.audience || format ? (
          <dl className="research-meta">
            {brief?.angle ? (
              <div>
                <dt>Angle</dt>
                <dd>{brief.angle}</dd>
              </div>
            ) : null}
            {brief?.audience ? (
              <div>
                <dt>For</dt>
                <dd>{brief.audience}</dd>
              </div>
            ) : null}
            {format ? (
              <div>
                <dt>Format</dt>
                <dd>{format}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </section>

      {summary.length > 0 ? (
        <section className="ws-block research-read">
          <h3>What you need to know</h3>
          {summary.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </section>
      ) : null}

      {keyPoints.length > 0 ? (
        <section className="ws-block">
          <h3>Points to land</h3>
          <ol className="research-points">
            {keyPoints.map((point, index) => (
              <li key={index}>{point}</li>
            ))}
          </ol>
        </section>
      ) : null}

      {facts.length > 0 ? (
        <section className="ws-block">
          <h3>Facts and quotes you can use</h3>
          <ul className="research-facts">
            {facts.map((item, index) => (
              <li key={`${item.type}-${index}`} className={item.type === "Quote" ? "is-quote" : undefined}>
                <span className={`material-type is-${item.type.toLowerCase()}`}>{item.type}</span>
                <div className="min-w-0">
                  <p>{item.content}</p>
                  {item.url ? (
                    <a className="research-cite" href={item.url} target="_blank" rel="noreferrer">
                      {item.source} ↗
                    </a>
                  ) : (
                    <small className="research-cite">{item.source}</small>
                  )}
                </div>
                <CopyButton text={item.content} label="Copy" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {questions.length > 0 ? (
        <section className="ws-block">
          <h3>What viewers ask</h3>
          <ul className="research-questions">
            {questions.map((question) => (
              <li key={question}>{question}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {(research?.risks?.length ?? 0) > 0 ? (
        <section className="ws-block">
          <h3>Check before you say it</h3>
          <ul className="rt-plain is-check">
            {research!.risks!.map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {ideas.length > 0 ? (
        <section className="ws-block">
          <h3>Other angles</h3>
          <ul className="idea-list">
            {ideas.map((idea) => (
              <li key={idea}>{idea}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {(contextAttachments?.length ?? 0) > 0 ? (
        <section className="ws-block">
          <h3>Your files</h3>
          <ul className="file-list">
            {contextAttachments!.map((file) => {
              const status = contextAttachmentStatus(file);
              return (
                <li key={`${file.filename}-${file.sizeBytes}`}>
                  <span className="file-name">{file.filename}</span>
                  {status.summary ? <small>{status.summary}</small> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {refs.length > 0 ? (
        <section className="ws-block">
          <h3>Videos already made on this</h3>
          <ul className="ref-list">
            {refs.map((card, index) => (
              <li key={`${card.title}-${index}`}>
                {card.thumbUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={card.thumbUrl} alt="" />
                ) : (
                  <span className="ref-thumb" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  {card.url ? (
                    <a href={card.url} target="_blank" rel="noreferrer">
                      {card.title}
                    </a>
                  ) : (
                    <p className="ref-title">{card.title}</p>
                  )}
                  <small>
                    {[card.viewsLabel, card.opportunity ? `Gap: ${card.opportunity}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {sources.length > 0 ? (
        <details className="id-more">
          <summary>
            Sources <span>{sources.length}</span>
          </summary>
          <ul className="source-list">
            {sources.map((source, index) => (
              <li key={`${source.label}-${index}`}>
                <a className="link-quiet" href={source.url} target="_blank" rel="noreferrer">
                  {source.label}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <StageNext href={hrefFor("thumbnail")} label="Next: Thumbnail" />
    </div>
  );
}

function StageHead({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: ReactNode;
}) {
  return (
    <div className="stage-head">
      <div>
        <h2>{title}</h2>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}

function StageNext({ href, label }: { href: string; label: string }) {
  return (
    <div className="stage-next">
      <Link href={href} className="btn-primary">
        {label} →
      </Link>
    </div>
  );
}

/* ========================================================================= */
/* 2. STAGE 2: THUMBNAIL PACKAGING + SIMULATED FEED                          */
/* ========================================================================= */
function PackagePane({
  portrait,
  videoId,
  packages,
  identityReady,
  identityCount,
  packageThumbUrls,
  storageReady,
  thumbGenerationEnabled,
  thumbBest,
  nextHref,
}: {
  videoId: string;
  packages: PackageRow[];
  portrait?: boolean;
  identityReady: boolean;
  identityCount: number;
  packageThumbUrls: Record<string, string | null>;
  storageReady: boolean;
  thumbGenerationEnabled: boolean;
  thumbBest: ThumbBest | null;
  nextHref: string;
}) {
  const generationOn = thumbGenerationEnabled && storageReady;
  return (
    <div className="stage">
      <StageHead title="Thumbnails" sub="Three ways to package this video.">
        <IdentityChip ready={identityReady} count={identityCount} />
      </StageHead>

      {!storageReady ? (
        <p className="status-note">Thumbnail images are unavailable right now. Titles are saved.</p>
      ) : null}

      {generationOn && thumbBest?.ask ? <BestThumbQuestion videoId={videoId} price={thumbBest.price} /> : null}

      <ul className={`thumb-grid${portrait ? " is-portrait" : ""}`}>
        {packages.map((item, index) => (
          <ThumbCard
            key={item.id}
            videoId={videoId}
            packageId={item.id}
            label={String.fromCharCode(65 + index)}
            title={item.title}
            textOnThumb={thumbText(item.thumbSpecJson)}
            recommended={Boolean(item.recommended)}
            portrait={portrait}
            hasFile={Boolean(item.thumbR2Key)}
            generationEnabled={generationOn}
            bestCreditsLeft={thumbBest?.creditsLeft ?? null}
            bestPrice={thumbBest?.price}
            best={thumbTier(item.thumbSpecJson) === "best"}
            view={packageThumbView({
              thumbUrl: packageThumbUrls[item.id] ?? null,
              thumbR2Key: item.thumbR2Key,
              identityReady,
            })}
          />
        ))}
      </ul>

      <StageNext href={nextHref} label="Next: Script" />
    </div>
  );
}

/** Asked once (Starter and Pro), on the first package with thumbnails. */
function BestThumbQuestion({ videoId, price }: { videoId: string; price: number }) {
  return (
    <div className="thumb-ask">
      <p>
        Add a best thumbnail to every package?
        <small>{price} credits each. Change it anytime in Settings.</small>
      </p>
      <form action={setBestThumbDefault}>
        <input type="hidden" name="videoId" value={videoId} />
        <button name="value" value="true" className="btn-secondary btn-sm">
          Yes · {price}
        </button>
        <button name="value" value="false" className="btn-ghost">
          No
        </button>
      </form>
    </div>
  );
}

function thumbTier(spec: unknown): string | null {
  if (!spec || typeof spec !== "object") return null;
  const tier = (spec as { imageTier?: unknown }).imageTier;
  return typeof tier === "string" ? tier : null;
}

function thumbText(spec: unknown): string | null {
  if (!spec || typeof spec !== "object") return null;
  const text = (spec as { textOnThumb?: unknown }).textOnThumb;
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

/* ========================================================================= */
/* 3. STAGE 3: SCRIPT EDITORIAL MANUSCRIPT                                   */
/* ========================================================================= */
function ScriptPane({
  videoId,
  sections,
  view,
  hrefFor,
}: {
  videoId: string;
  sections: SectionRow[];
  view: FilmView;
  hrefFor: (tab: WorkspaceTab, view?: FilmView) => string;
}) {
  const totalS = sections.reduce((sum, section) => sum + section.estS, 0);
  const field = view === "script" ? "fullScript" : "talkingPoints";
  const words = sections.reduce((sum, section) => sum + countWords(section[field]), 0);
  const fullText = sections.map((section) => `${section.title}\n\n${section[field]}`).join("\n\n");
  return (
    <div className="stage">
      <div className="script-bar">
        <div className="segmented-tabs" role="group" aria-label="Script view">
          <Link href={hrefFor("script", "script")} aria-current={view === "script" ? "true" : undefined}>
            Full script
          </Link>
          <Link href={hrefFor("script", "talking")} aria-current={view === "talking" ? "true" : undefined}>
            Talking points
          </Link>
        </div>
        <span className="script-meta">
          {words} words · about {formatEst(totalS)}
        </span>
        <CopyButton text={fullText} label={view === "script" ? "Copy script" : "Copy talking points"} />
      </div>

      <article className="script-doc">
        {sections.map((section) => (
          <section key={section.id} id={`section-${section.idx}`} className="script-part">
            <header className="script-part-head">
              <h3>{section.title}</h3>
              <span className="script-time">
                {section.startLabel} · {formatEst(section.estS)}
              </span>
              <div className="beat-tools">
                <form action={toggleSectionLock}>
                  <input type="hidden" name="videoId" value={videoId} />
                  <input type="hidden" name="sectionId" value={section.id} />
                  <input type="hidden" name="locked" value={section.locked ? "0" : "1"} />
                  <button
                    className="id-lock"
                    aria-pressed={section.locked}
                    aria-label={section.locked ? "Unlock section" : "Lock section"}
                    title={section.locked ? "Locked — Teal won’t rewrite this" : "Lock so Teal never rewrites this"}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <rect x="5" y="11" width="14" height="10" rx="2" />
                      <path d={section.locked ? "M8 11V7a4 4 0 0 1 8 0v4" : "M8 11V7a4 4 0 0 1 7.5-2"} />
                    </svg>
                  </button>
                </form>
                <form action={openFilmMode}>
                  <input type="hidden" name="videoId" value={videoId} />
                  <input type="hidden" name="idx" value={String(section.idx)} />
                  <button className="id-lock" aria-label="Teleprompter from here" title="Teleprompter from here">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </button>
                </form>
              </div>
            </header>
            <ScriptEditor
              key={`${section.id}-${view}`}
              videoId={videoId}
              sectionId={section.id}
              field={field}
              text={section[field]}
              locked={section.locked}
            />
          </section>
        ))}
      </article>

      <StageNext href={hrefFor("edit")} label="Next: Edit" />
    </div>
  );
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/* ========================================================================= */
/* 4. STAGE 4: EDIT TIMELINE LEDGER + MOTION ASSETS                          */
/* ========================================================================= */
function EditPane({
  videoId,
  editPlan,
  sections,
  moments,
}: {
  videoId: string;
  editPlan: EditPlan | null;
  sections: SectionRow[];
  moments: MomentRow[];
}) {
  const rows = editPlan?.rows ?? [];
  const idxBySection = new Map(sections.map((section) => [section.id, section.idx]));
  const shotsFor = (index: number) =>
    moments.filter((moment) => moment.sectionId && idxBySection.get(moment.sectionId) === index);
  const placed = new Set(rows.flatMap((_, index) => shotsFor(index).map((m) => m.id)));
  const loose = moments.filter((moment) => !placed.has(moment.id));
  const hasMotion = rows.some((row) => row.motionCue?.trim());
  return (
    <div className="stage">
      <StageHead title="Edit" sub="One row per beat: what to film, what to show, where it moves." />

      {rows.length ? (
        <div className="edit-table-wrap">
          <table className="edit-table">
            <colgroup>
              <col className="c-time" />
              <col className="c-beat" />
              <col className="c-screen" />
              <col className="c-shot" />
              {hasMotion ? <col className="c-motion" /> : null}
              <col className="c-action" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Beat</th>
                <th scope="col">On screen</th>
                <th scope="col">Shot</th>
                {hasMotion ? <th scope="col">Motion</th> : null}
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const shots = shotsFor(index);
                return (
                  <tr key={`${row.timeLabel}-${row.beat}`}>
                    <td className="edit-time">{row.timeLabel}</td>
                    <td>
                      <p className="edit-beat">{row.beat}</p>
                      <Link href={`/videos/${videoId}?tab=script#section-${index}`} className="edit-ref">
                        In script ↗
                      </Link>
                    </td>
                    <td>{row.onScreen?.trim() ? <Points text={row.onScreen} /> : <span className="edit-none">—</span>}</td>
                    <td>
                      {shots.length ? (
                        <ul className="edit-shots">
                          {shots.map((moment) => (
                            <li key={moment.id}>
                              <span className={`shot-tag${moment.kind === "generate" ? " is-gen" : ""}`}>
                                {moment.kind === "generate" ? "Generate" : "Film"}
                              </span>
                              <b>{moment.title}</b>
                              <Points text={moment.prompt} />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        row.capture?.trim() ? <Points text={row.capture} /> : <span className="edit-none">—</span>
                      )}
                    </td>
                    {hasMotion ? <td>{row.motionCue?.trim() || <span className="edit-none">—</span>}</td> : null}
                    <td>
                      <div className="edit-action">
                        {shots.map((moment) => (
                          <ShotAction key={moment.id} videoId={videoId} moment={moment} />
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {loose.map((moment) => (
                <tr key={moment.id}>
                  <td className="edit-time">—</td>
                  <td>
                    <p className="edit-beat">{moment.title}</p>
                  </td>
                  <td>
                    <span className="edit-none">—</span>
                  </td>
                  <td>
                    <ul className="edit-shots">
                      <li>
                        <span className={`shot-tag${moment.kind === "generate" ? " is-gen" : ""}`}>
                          {moment.kind === "generate" ? "Generate" : "Film"}
                        </span>
                        <Points text={moment.prompt} />
                      </li>
                    </ul>
                  </td>
                  {hasMotion ? (
                    <td>
                      <span className="edit-none">—</span>
                    </td>
                  ) : null}
                  <td>
                    <div className="edit-action">
                      <ShotAction videoId={videoId} moment={moment} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ws-empty">No edit plan yet.</p>
      )}

      <StageNext href={`/videos/${videoId}?tab=kit`} label="Next: Kit" />
    </div>
  );
}

/**
 * Edit notes arrive as run-on sentences. Split them into short points, bold a
 * leading "Label:" and set spoken lines apart so an editor can scan the row.
 */
function Points({ text }: { text: string }) {
  // Keep spoken lines whole: swap quotes for tokens before splitting.
  const quotes: string[] = [];
  const masked = text.replace(
    /(^|[\s:(])['"“‘]((?:[^'"”’]|['’](?=[a-z]))[\s\S]{1,}?)['"”’](?=[\s.,;:!?)]|$)/g,
    (_match, lead: string, quote: string) => `${lead}\u0000${quotes.push(quote) - 1}\u0000`,
  );
  const items = masked
    .split(/;\s+|(?<=[.!?])\s+(?=[A-Z\u0000])|\s+[—–]\s+(?=[A-Z])/)
    .map((item) => item.trim().replace(/\.$/, ""))
    .filter(Boolean);
  const render = (value: string) =>
    value.split(/\u0000(\d+)\u0000/).map((part, index) =>
      index % 2 ? (
        <q key={index} className={quotes[Number(part)]!.length > 36 ? "is-line" : undefined}>
          {quotes[Number(part)]}
        </q>
      ) : part ? (
        <span key={index}>{part}</span>
      ) : null,
    );
  return (
    <ul className="edit-points">
      {items.map((item, index) => {
        const label = item.match(/^([^:\u0000.]{2,60}):\s+(.+)$/);
        return (
          <li key={index}>
            {label ? <b>{label[1]}</b> : null}
            {render(label ? label[2] : item)}
          </li>
        );
      })}
    </ul>
  );
}

function ShotAction({ videoId, moment }: { videoId: string; moment: MomentRow }) {
  if (moment.kind === "generate") {
    return moment.status === "ready" ? (
      <span className="status-pill is-done">Generated</span>
    ) : (
      <GenerateBrollButton videoId={videoId} momentId={moment.id} />
    );
  }
  return moment.status === "ready" ? (
    <span className="status-pill is-done">Planned</span>
  ) : (
    <form action={markMomentFilmed}>
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="momentId" value={moment.id} />
      <button className="btn-ghost">Mark planned</button>
    </form>
  );
}

/* ========================================================================= */
/* 5. STAGE 5: KIT PRE-FLIGHT DECK                                           */
/* ========================================================================= */
function PublishPane({
  video,
  chosen,
  packages,
  sections,
  includePublishSources,
  extraSeoTags,
  kit,
}: {
  video: VideoRow;
  chosen: PackageRow | null;
  packages: PackageRow[];
  sections: SectionRow[];
  includePublishSources: boolean;
  extraSeoTags: boolean;
  kit: KitPack | null;
}) {
  const copy = kitDeckCopy({
    chosenTitle: chosen?.title,
    kit,
    topic: video.topicInput,
  });
  const title = copy.title;
  const titles = [
    title,
    ...packages.map((pkg) => pkg.title),
  ].filter((value, index, all) => value && all.indexOf(value) === index);
  const chapters = kit?.chapters ?? chaptersFromSections(sections);
  const baseDescription = cleanKitDescription(
    copy.description ??
    publishDescription({
      title,
      topic: video.topicInput,
      sections,
      includePublishSources,
      extraSeoTags,
    }),
  );
  // One description, the way it gets pasted: chapters and credits live inside it.
  const description = [
    baseDescription.trim(),
    chapters && !/^\s*\d{1,2}:\d{2}/m.test(baseDescription) ? `Chapters\n${chapters}` : null,
    kit?.sources && !baseDescription.includes(kit.sources.trim()) ? `Credits\n${kit.sources}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
  const tags = kit?.tags ?? [];
  const needsLikeness = publishNeedsLikenessApproval({
    thumbSpec: chosen?.thumbSpecJson,
    likenessApprovedAt: video.likenessApprovedAt,
  });

  return (
    <div className="stage">
      <StageHead title="Kit" sub="Everything YouTube Studio asks for, ready to paste.">
        <a
          href="https://studio.youtube.com"
          target="_blank"
          rel="noreferrer"
          className="btn-secondary"
        >
          Open YouTube Studio ↗
        </a>
      </StageHead>

      {needsLikeness ? (
        <div className="attention-bar">
          <p>
            <strong>Approve your face for this Video.</strong> The thumbnail uses
            your likeness.
          </p>
          <form action={approveVideoLikeness}>
            <input type="hidden" name="videoId" value={video.id} />
            <button className="btn-attention">Approve</button>
          </form>
        </div>
      ) : null}

      <KitSection label="Video titles">
        <ul className="kit-titles">
          {titles.map((item, index) => (
            <li key={item}>
              <span className="kit-letter">{String.fromCharCode(65 + index)}</span>
              <p>{item}</p>
              {index === 0 ? <span className="kit-pick">★ Top pick</span> : null}
              <CopyButton text={item} label={`Copy title ${String.fromCharCode(65 + index)}`} />
            </li>
          ))}
        </ul>
      </KitSection>

      <KitSection label="Video description" copyText={description} copyLabel="Copy description">
        <DescriptionText text={description} />
      </KitSection>

      {tags.length > 0 ? (
        <KitSection label="Video tags" copyText={tags.join(", ")} copyLabel="Copy all tags">
          <div className="kit-tags">
            {tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        </KitSection>
      ) : extraSeoTags ? (
        <KitSection label="Video tags">
          <p className="ws-empty">{PUBLISH_TAGS_NOTE}</p>
        </KitSection>
      ) : null}
    </div>
  );
}

const DESCRIPTION_HEADINGS = /^(chapters|timestamps|sources|sources and credits|credits|links|tags)\s*:?\s*$/i;

/** Description as pasted, with chapters and credits picked out so they're easy to check. */
function DescriptionText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="kit-text">
      {lines.map((line, index) => {
        const time = line.match(/^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—]?\s*(.*)$/);
        if (time)
          return (
            <span key={index} className="kit-chapter">
              <b>{time[1]}</b> {time[2]}
              {"\n"}
            </span>
          );
        if (DESCRIPTION_HEADINGS.test(line.trim()))
          return (
            <span key={index} className="kit-subhead">
              {line.trim()}
              {"\n"}
            </span>
          );
        return <span key={index}>{line}{"\n"}</span>;
      })}
    </div>
  );
}

function KitSection({
  label,
  copyText,
  copyLabel,
  children,
}: {
  label: string;
  copyText?: string;
  copyLabel?: string;
  children: ReactNode;
}) {
  return (
    <section className="kit-section">
      <div className="kit-head">
        <h3 className="kit-label">{label}</h3>
        {copyText ? <CopyButton text={copyText} label={copyLabel ?? `Copy ${label}`} /> : null}
      </div>
      {children}
    </section>
  );
}

/* ========================================================================= */
/* 6. STAGE 6: RESULTS & TELEMETRY                                           */
/* ========================================================================= */
function ResultsPane({
  video,
  interventions,
  lessons,
  catalog,
  reach,
}: {
  video: VideoRow;
  interventions: InterventionRow[];
  lessons: LessonRow[];
  catalog: YoutubeCatalogFacts | null;
  reach: {
    impressions: number;
    browseCtr: number | null;
    searchCtr: number | null;
  };
}) {
  const youtubeVideoId = video.youtubeVideoId;
  const stats = catalogStatLines(catalog);
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-[var(--text-primary)]">
          Performance Facts & Intervention Log
        </h2>
        <p className="page-sub">
          {resultsNarrative(video)}
        </p>
      </div>

      {youtubeVideoId ? (
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 space-y-3 text-xs shadow-xs">
          <h3 className="font-bold text-[var(--text-primary)] font-mono">
            YouTube Facts ({youtubeVideoId})
          </h3>
          {stats.title ? (
            <p className="font-bold text-[var(--text-primary)] text-sm">
              {stats.title}
            </p>
          ) : null}
          {stats.views || stats.hold ? (
            <p className="text-[var(--text-secondary)] font-mono">
              {[stats.views, stats.hold].filter(Boolean).join(" · ")}
            </p>
          ) : null}
          {reach.impressions > 0 ? (
            <p className="text-[var(--accent-emerald)] font-mono">
              Reach: {formatImpressions(reach.impressions)} impressions
              {formatStoredCtr(reach.browseCtr)
                ? ` · Browse CTR ${formatStoredCtr(reach.browseCtr)}`
                : ""}
              {formatStoredCtr(reach.searchCtr)
                ? ` · Search CTR ${formatStoredCtr(reach.searchCtr)}`
                : ""}
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 space-y-3 shadow-xs">
        <h3 className="font-bold text-[var(--text-primary)] text-xs font-mono">
          Intervention Timeline
        </h3>
        {interventions.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] font-mono">
            No interventions recorded yet.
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

      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 space-y-3 shadow-xs">
        <h3 className="font-bold text-[var(--text-primary)] text-xs font-mono">
          Verified Lessons
        </h3>
        {lessons.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] font-mono">
            {NO_LESSON_YET}
          </p>
        ) : (
          <ul className="grid gap-2">
            {lessons.map((lesson) => (
              <li
                key={lesson.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3 space-y-1"
              >
                <p className="font-bold text-[var(--accent-emerald)] font-mono">
                  {lessonKindCopy(lesson.kind)} ·{" "}
                  {lessonConfidenceCopy(lesson.confidence)}
                </p>
                <p className="text-[var(--text-primary)]">{lesson.belief}</p>
                <p className="text-xs text-[var(--text-dim)]">
                  {lessonAppliedCopy(lesson.applied)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

