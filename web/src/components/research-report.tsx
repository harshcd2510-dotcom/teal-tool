"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { produceFromResearch, startVideoFromTool } from "@/app/tools/actions";
import { ToolIcon } from "@/components/tool-icon";
import { CopyButton } from "@/components/video-workspace-client";
import {
  researchHasContent,
  researchNotesForVideo,
  researchReportText,
  VERDICT_LABEL,
  type ResearchSourceRow,
  type ResearchVideo,
  type TopicResearch,
} from "@/lib/research/topic-report";

/**
 * The Research tool's report. The topic comes first: learning it is the main
 * part. "For your video" looks at it as a YouTube video, and "Should you make it?" is a short take
 * at the end. Every block hides when empty; every number links to the page it came from.
 */
export function ResearchReport({
  report,
  idPrefix,
  runId = null,
}: {
  report: TopicResearch;
  idPrefix: string;
  /** The saved run: what "Use this research" points at. Null for an unsaved result. */
  runId?: string | null;
}) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const byN = new Map(report.sources.map((row) => [row.n, row]));
  const webCount = report.sources.filter((row) => row.kind === "web").length;
  const notes = researchNotesForVideo(report);

  if (!researchHasContent(report)) {
    return (
      <div className="stage research-tool">
        <div className="rt-empty" role="status">
          <p>
            {report.coverage.web || report.coverage.model
              ? "Teal couldn’t find solid research on this. Try a more specific topic or a question."
              : "Research needs web search and Teal’s research model, and neither is available right now. Try again later."}
          </p>
        </div>
      </div>
    );
  }

  const topicBlocks: Array<{ key: string; label: string; node: ReactNode }> = [];
  const videoBlocks: Array<{ key: string; label: string; node: ReactNode }> = [];
  const cite = (n: number | null | undefined) => <Cite n={n ?? null} source={n != null ? byN.get(n) : undefined} href={n != null ? `#${id(`src-${n}`)}` : undefined} />;

  if (report.sections.length) {
    topicBlocks.push({
      key: "picture",
      label: "The full picture",
      node: (
        <div className="rt-picture">
          {report.sections.map((section, index) => (
            <article key={index} className="rt-section">
              <h4>{section.heading}</h4>
              {section.body.split("\n\n").map((paragraph, p, all) => (
                <p key={p}>
                  {paragraph}
                  {p === all.length - 1 && section.cites.length ? (
                    <span className="rt-cites">
                      {section.cites.map((n) => (
                        <span key={n}>{cite(n)}</span>
                      ))}
                    </span>
                  ) : null}
                </p>
              ))}
            </article>
          ))}
        </div>
      ),
    });
  }
  if (report.terms.length) {
    topicBlocks.push({
      key: "terms",
      label: "Key terms",
      node: (
        <dl className="rt-terms">
          {report.terms.map((row) => (
            <div key={row.term}>
              <dt>{row.term}</dt>
              <dd>{row.meaning}</dd>
            </div>
          ))}
        </dl>
      ),
    });
  }
  if (report.timeline.length) {
    topicBlocks.push({
      key: "timeline",
      label: "Timeline",
      node: (
        <ol className="rt-timeline">
          {report.timeline.map((row, index) => (
            <li key={index}>
              <span className="rt-when">{row.when}</span>
              <p>
                {row.what} {cite(row.cite)}
              </p>
            </li>
          ))}
        </ol>
      ),
    });
  }
  if (report.facts.length) {
    topicBlocks.push({
      key: "facts",
      label: "Facts and numbers",
      node: (
        <ul className="research-facts">
          {report.facts.map((row, index) => (
            <li key={index}>
              <span className={`material-type is-${row.stat ? "stat" : "fact"}`}>{row.stat ? "Stat" : "Fact"}</span>
              <div className="min-w-0">
                <p>{row.text}</p>
                <SourceTag source={row.cite != null ? byN.get(row.cite) : undefined} />
              </div>
              <CopyButton text={row.text} label="Copy fact" />
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (report.stories.length) {
    topicBlocks.push({
      key: "stories",
      label: "Stories",
      node: (
        <ul className="rt-cards">
          {report.stories.map((row, index) => (
            <li key={index}>
              <h4>{row.title}</h4>
              {row.text.split("\n\n").map((paragraph, p) => (
                <p key={p}>{paragraph}</p>
              ))}
              <SourceTag source={row.cite != null ? byN.get(row.cite) : undefined} />
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (report.people.length) {
    topicBlocks.push({
      key: "people",
      label: "Key people",
      node: (
        <ul className="rt-people">
          {report.people.map((row) => (
            <li key={row.name}>
              <span className="rt-avatar" aria-hidden="true">
                {row.name.trim().charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0">
                <strong>{row.name}</strong>
                <p>{row.who}</p>
              </div>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (report.quotes.length) {
    topicBlocks.push({
      key: "quotes",
      label: "Quotes",
      node: (
        <ul className="rt-quotes">
          {report.quotes.map((row, index) => (
            <li key={index}>
              <blockquote>“{row.text}”</blockquote>
              <p>
                — {row.who} {cite(row.cite)}
              </p>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (report.latest.length) {
    topicBlocks.push({
      key: "latest",
      label: "What’s new",
      node: (
        <ol className="rt-timeline is-latest">
          {report.latest.map((row, index) => (
            <li key={index}>
              <span className="rt-when">{row.when}</span>
              <p>
                {row.what} {cite(row.cite)}
              </p>
            </li>
          ))}
        </ol>
      ),
    });
  }

  if (report.hooks.length) {
    videoBlocks.push({
      key: "hooks",
      label: "Hook material",
      node: (
        <ul className="rt-hooks">
          {report.hooks.map((row, index) => (
            <li key={index}>
              <p className="rt-hook">{row.text}</p>
              {row.why ? <p className="rt-why">{row.why}</p> : null}
              <div className="rt-row">
                <SourceTag source={byN.get(row.cite)} />
                <CopyButton text={row.text} label="Copy hook fact" />
              </div>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (report.myths.length) {
    videoBlocks.push({
      key: "myths",
      label: "Myths vs. truth",
      node: (
        <ul className="rt-myths">
          {report.myths.map((row, index) => (
            <li key={index}>
              <div>
                <span className="rt-tag is-myth">Myth</span>
                <p>{row.myth}</p>
              </div>
              <div>
                <span className="rt-tag is-truth">Truth</span>
                <p>
                  {row.truth} {cite(row.cite)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (report.debates.length) {
    videoBlocks.push({
      key: "debates",
      label: "Where people disagree",
      node: (
        <div className="rt-debates">
          {report.debates.map((row, index) => (
            <article key={index}>
              <h4>
                {row.question} {cite(row.cite)}
              </h4>
              <ul>
                {row.sides.map((side, s) => (
                  <li key={s}>
                    <strong>{side.side}</strong>
                    <p>{side.case}</p>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      ),
    });
  }
  if (report.questions.length) {
    videoBlocks.push({
      key: "questions",
      label: "What viewers ask",
      node: (
        <ul className="research-questions">
          {report.questions.map((question) => (
            <li key={question}>{question}</li>
          ))}
        </ul>
      ),
    });
  }
  if (report.visuals.length) {
    videoBlocks.push({
      key: "visuals",
      label: "Worth showing on screen",
      node: (
        <ul className="rt-plain is-visual">
          {report.visuals.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      ),
    });
  }
  if (report.checkFirst.length) {
    videoBlocks.push({
      key: "check",
      label: "Check before you say it",
      node: (
        <ul className="rt-plain is-check">
          {report.checkFirst.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      ),
    });
  }
  videoBlocks.push({
    key: "videos",
    label: "Videos already made",
    node: report.videos.length ? (
      <VideoList videos={report.videos} />
    ) : (
      <p className="ws-empty">
        No existing videos found. Teal looks for them in web results and in the channels you pick with +. A full YouTube search comes later.
      </p>
    ),
  });
  if (report.angles.length) {
    videoBlocks.push({
      key: "angles",
      label: "Angles for your video",
      node: (
        <ul className="rt-angles">
          {report.angles.map((row, index) => (
            <li key={row.title}>
              <div className="min-w-0">
                <h4>{row.title}</h4>
                <p>{row.pitch}</p>
              </div>
              {runId ? (
                <form action={produceFromResearch}>
                  <input type="hidden" name="researchRunId" value={runId} />
                  <input type="hidden" name="angle" value={index} />
                  <button className="btn-secondary" title="Produce the full Video on this angle, from this research">
                    Make this →
                  </button>
                </form>
              ) : (
                <form action={startVideoFromTool}>
                  <input type="hidden" name="slug" value="research" />
                  <input type="hidden" name="topic" value={row.title} />
                  <input type="hidden" name="notes" value={`${notes}\n\nAngle: ${row.pitch}`} />
                  <button className="btn-secondary">Make this →</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ),
    });
  }

  const toc = [
    ...topicBlocks.map((block) => ({ key: block.key, label: block.label })),
    ...videoBlocks.filter((block) => block.key !== "videos" || report.videos.length).map((block) => ({ key: block.key, label: block.label })),
    ...(report.verdict ? [{ key: "verdict", label: "Should you make it?" }] : []),
    ...(report.sources.length ? [{ key: "sources", label: `Sources · ${report.sources.length}` }] : []),
  ];
  const asOf = new Date(report.coverage.asOf);
  const asOfLabel = Number.isNaN(asOf.getTime())
    ? null
    : asOf.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const meta = [
    webCount ? `${webCount} source${webCount === 1 ? "" : "s"} read` : "",
    report.videos.length ? `${report.videos.length} video${report.videos.length === 1 ? "" : "s"} on YouTube` : "",
  ].filter(Boolean);

  return (
    <div className="stage research-tool">
      <header className="rt-hero">
        <div className="rt-hero-top">
          <p className="research-kicker">Research</p>
          <CopyButton text={researchReportText(report)} label="Copy research" />
        </div>
        <h2 className="rt-title">{report.topic.split("\n")[0]}</h2>
        {report.overview ? <p className="rt-overview">{report.overview}</p> : null}
        <p className="rt-meta" suppressHydrationWarning>
          {[...meta, asOfLabel].filter(Boolean).join(" · ")}
        </p>
        {runId ? <UseResearchRow runId={runId} /> : null}
      </header>

      {!report.coverage.web ? (
        <p className="rt-note" role="note">
          Web search was off for this run, so this comes from Teal’s background knowledge without sources. Numbers and quotes are left out. Check facts before you film.
        </p>
      ) : !report.coverage.model ? (
        <p className="rt-note" role="note">
          Teal’s research model was unavailable, so these are the search notes as found, with their sources.
        </p>
      ) : null}

      {toc.length > 2 ? (
        <nav className="rt-toc" aria-label="In this research">
          {toc.map((item) => (
            <a key={item.key} href={`#${id(item.key)}`}>
              {item.label}
            </a>
          ))}
        </nav>
      ) : null}

      {topicBlocks.length ? (
        <div className="rt-part">
          <h3 className="rt-part-title">The topic</h3>
          {topicBlocks.map((block) => (
            <section key={block.key} id={id(block.key)} className="ws-block rt-block">
              <h3>{block.label}</h3>
              {block.node}
            </section>
          ))}
        </div>
      ) : null}

      <div className="rt-part">
        <h3 className="rt-part-title">For your video</h3>
        {videoBlocks.map((block) => (
          <section key={block.key} id={id(block.key)} className="ws-block rt-block">
            <h3>{block.label}</h3>
            {block.node}
          </section>
        ))}
      </div>

      {report.verdict ? (
        <section id={id("verdict")} className={`rt-verdict is-${report.verdict.call}`} aria-label="Should you make it?">
          <div className="rt-verdict-head">
            <p className="research-kicker">Should you make it?</p>
            <span className="rt-call">{VERDICT_LABEL[report.verdict.call]}</span>
          </div>
          <p className="rt-verdict-line">{report.verdict.headline}</p>
          {report.verdict.for.length || report.verdict.against.length ? (
            <div className="rt-verdict-cols">
              {report.verdict.for.length ? (
                <div>
                  <h4>For</h4>
                  <ul>
                    {report.verdict.for.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {report.verdict.against.length ? (
                <div>
                  <h4>Against</h4>
                  <ul>
                    {report.verdict.against.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
          <p className="rt-fine">Teal’s take from this research only. No search volume, view or CTR predictions.</p>
        </section>
      ) : null}

      {report.sources.length ? (
        <section id={id("sources")} className="ws-block rt-block">
          <h3>Sources</h3>
          <ol className="rt-sources">
            {report.sources.map((row) => (
              <li key={row.n} id={id(`src-${row.n}`)}>
                <span className="rt-n">{row.n}</span>
                <div className="min-w-0">
                  {row.url ? (
                    <a href={row.url} target="_blank" rel="noreferrer">
                      {row.title}
                    </a>
                  ) : (
                    <span>{row.title}</span>
                  )}
                  <small>{row.kind === "web" ? row.host : row.kind === "link" ? `Your link · ${row.host}` : "From what you wrote"}</small>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {runId ? (
        <UseResearchPanel runId={runId} promise={report.brief?.promise ?? null} />
      ) : (
        <form action={startVideoFromTool} className="tool-handoff">
          <input type="hidden" name="slug" value="research" />
          <input type="hidden" name="topic" value={report.topic} />
          <input type="hidden" name="notes" value={notes} />
          <p>
            <strong>Ready?</strong> Make this video. Teal starts from this research.
          </p>
          <button className="btn-secondary">Produce a Video →</button>
        </form>
      )}
    </div>
  );
}

/** The tools a research run can feed, each opened with the research attached. */
const USE_IN = [
  { slug: "script", label: "Write the script" },
  { slug: "packaging", label: "Make the thumbnail" },
  { slug: "broll", label: "Plan B-roll" },
  { slug: "metadata", label: "Write metadata" },
] as const;

/** In the header: the same choices, small, so they are there before the reading starts. */
function UseResearchRow({ runId }: { runId: string }) {
  return (
    <div className="rt-use-row">
      <form action={produceFromResearch}>
        <input type="hidden" name="researchRunId" value={runId} />
        <button className="btn-primary">Produce the full Video →</button>
      </form>
      {USE_IN.map((item) => (
        <Link key={item.slug} href={`/tools/${item.slug}?research=${runId}`} className="pill rt-use-chip">
          <ToolIcon slug={item.slug} size={15} />
          {item.label}
        </Link>
      ))}
    </div>
  );
}

/** At the end of the report: make the video from this research, all of it or one piece. */
function UseResearchPanel({ runId, promise }: { runId: string; promise: string | null }) {
  return (
    <section className="rt-use" aria-label="Use this research">
      <div className="rt-use-main">
        <div className="min-w-0">
          <h3>Make the video from this research</h3>
          <p>
            Thumbnail, Script, Edit and Kit, all written from it. Research is already done, so Teal goes straight to the thumbnail.
          </p>
          {promise ? (
            <p className="rt-use-promise">
              <span>The video</span> {promise}
            </p>
          ) : null}
        </div>
        <form action={produceFromResearch}>
          <input type="hidden" name="researchRunId" value={runId} />
          <button className="btn-primary">Produce the full Video →</button>
        </form>
      </div>
      <div className="rt-use-tools">
        <p>Or use it for one piece:</p>
        <ul>
          {USE_IN.map((item) => (
            <li key={item.slug}>
              <Link href={`/tools/${item.slug}?research=${runId}`}>
                <ToolIcon slug={item.slug} size={18} />
                <span>{item.label}</span>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Cite({ n, source, href }: { n: number | null; source?: ResearchSourceRow; href?: string }) {
  if (n == null || !source || !href) return null;
  return (
    <a className="rt-cite" href={href} title={source.kind === "web" ? source.host : source.title}>
      {n}
    </a>
  );
}

function SourceTag({ source }: { source?: ResearchSourceRow }) {
  if (!source) return <small className="research-cite">Teal’s background knowledge</small>;
  const label = source.kind === "web" ? source.host : source.title;
  return source.url ? (
    <a className="research-cite" href={source.url} target="_blank" rel="noreferrer">
      [{source.n}] {label} ↗
    </a>
  ) : (
    <small className="research-cite">
      [{source.n}] {label}
    </small>
  );
}

const ORIGIN_LABEL: Record<ResearchVideo["from"], string> = {
  yours: "Your channel",
  library: "Your Library",
  link: "Your link",
  web: "Found on the web",
};

function VideoList({ videos }: { videos: ResearchVideo[] }) {
  return (
    <ul className="ref-list rt-videos">
      {videos.map((video) => (
        <li key={video.youtubeId}>
          <a href={video.url} target="_blank" rel="noreferrer" className="rt-thumb" aria-hidden="true" tabIndex={-1}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={video.thumbUrl} alt="" loading="lazy" />
          </a>
          <div className="min-w-0">
            <a href={video.url} target="_blank" rel="noreferrer">
              {video.title}
            </a>
            <small>{[video.channel, ORIGIN_LABEL[video.from]].filter(Boolean).join(" · ")}</small>
            {video.covers ? <p className="rt-covers">{video.covers}</p> : null}
            {video.gap ? (
              <p className="rt-gap">
                <strong>Gap:</strong> {video.gap}
              </p>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
