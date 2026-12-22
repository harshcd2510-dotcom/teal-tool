"use client";

import { signInWithGoogle } from "@/app/actions";
import { trimWhy } from "@/lib/videos/package-why";
import { CopyButton } from "@/components/video-workspace-client";
import { isNextRedirect } from "@/lib/http/is-next-redirect";
import { useActionState, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MenuItem, MenuToggle, PlusIcon, useMenuDismiss } from "@/components/composer-parts";
import { MENU_HINTS } from "@/lib/help/copy";
import {
  ChannelContextChip,
  ChannelContextFields,
  ChannelContextMenuRow,
  ChannelContextPanel,
  useChannelContext,
} from "@/components/context-chip";
import type { ContextChipOptions } from "@/lib/reference-library/context-pack";
import {
  deleteToolChat,
  listToolChats,
  openToolChat,
  renameToolChat,
  runTool,
  startVideoFromTool,
  type ToolRunOutput,
  type ToolRunState,
} from "@/app/tools/actions";
import { ResearchReport } from "@/components/research-report";
import { SessionList, type SessionItem } from "@/components/session-list";
import { BestChip, BestMenuItem } from "@/components/best-toggle";
import type { BestOffer } from "@/lib/llm/route-table";
import { relativeTime } from "@/lib/sessions/relative-time";
import type { ToolRunRecord, ToolSessionSummary } from "@/lib/tool-sessions/store";
import type {
  BrollDraft,
  PackageDraft,
  SectionDraft,
} from "@/lib/engines/types";
import { TOOLS, type ToolSlug } from "@/lib/tools";
import { formatEst } from "@/lib/videos/format";
import { LENGTH_PRESETS, type KitPack } from "@/lib/videos/production-package";
import { researchReportText } from "@/lib/research/topic-report";

type SavedRun = ToolRunRecord<ToolRunOutput>;

/** Keep `?session=` in step with the open session without re-rendering the page. */
function syncSessionParam(sessionId: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.delete("topic");
  url.searchParams.delete("research");
  if (sessionId) url.searchParams.set("session", sessionId);
  else url.searchParams.delete("session");
  window.history.replaceState(null, "", url);
}

function toItems(rows: ToolSessionSummary[]): SessionItem[] {
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    preview: row.runCount > 1 ? `${row.runCount} runs · ${row.preview}` : "",
    updatedAt: row.updatedAt,
  }));
}

export function ToolRun({
  slug,
  signedIn,
  initialTopic = "",
  head,
  sessions: initialSessions = [],
  initialSessionId = null,
  initialRuns = [],
  context = null,
  best = null,
  attachedResearch = null,
}: {
  /** Context chip options; null hides the chip. */
  context?: ContextChipOptions | null;
  /** Best toggle (its price comes from `TOOLS[slug].best`: ◆2–◆10 on the writing, ◆4 for the best image); null hides it. */
  best?: BestOffer | null;
  /** A Research run this tool writes from ("Use this research"). */
  attachedResearch?: { runId: string; topic: string } | null;
  slug: ToolSlug;
  signedIn: boolean;
  initialTopic?: string;
  head?: ReactNode;
  sessions?: ToolSessionSummary[];
  initialSessionId?: string | null;
  /** Runs of the open session, newest first. */
  initialRuns?: SavedRun[];
}) {
  const tool = TOOLS[slug];
  const firstInputs = initialRuns[0]?.inputs ?? {};
  const [research, setResearch] = useState(attachedResearch ?? researchFromInputs(firstInputs));
  const [topic, setTopic] = useState(
    initialTopic || initialRuns[0]?.topic || (attachedResearch ? attachedResearch.topic.split("\n")[0] ?? "" : ""),
  );
  const [notes, setNotes] = useState(String(firstInputs.notes ?? ""));
  const [sourceUrl, setSourceUrl] = useState(String(firstInputs.sourceUrl ?? ""));
  const [notesOpen, setNotesOpen] = useState(Boolean(firstInputs.notes));
  const [linkOpen, setLinkOpen] = useState(Boolean(firstInputs.sourceUrl));
  const [memory, setMemory] = useState(firstInputs.channelMemory !== "off");
  const [identity, setIdentity] = useState(firstInputs.identityOn !== "off");
  const [format, setFormat] = useState(String(firstInputs.format ?? "auto"));
  const [lengthKey, setLengthKey] = useState(String(firstInputs.lengthKey ?? "auto"));
  const [sessions, setSessions] = useState(initialSessions);
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [runs, setRuns] = useState<SavedRun[]>(initialRuns);
  const [railOpen, setRailOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState<"main" | "channels">("main");
  const [bestOn, setBestOn] = useState(false);
  const channelContext = useChannelContext({ collections: context?.collections ?? [], channels: context?.channels ?? [], recent: context?.recent ?? [] });
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuDismiss(menuRef, menuOpen, () => setMenuOpen(false));
  const control = TOOL_CONTROL[slug];
  const [state, formAction, pending] = useActionState(
    async (previous: ToolRunState, data: FormData) => {
      try {
        const result = await runTool(previous, data);
        // Best is a per-run choice: it switches back off once a run lands.
        if (result?.ok) setBestOn(false);
        return result;
      } catch (error) {
        if (isNextRedirect(error)) throw error;
        return {
          error:
            "Couldn’t complete this request. Your input is kept. Try again.",
        };
      }
    },
    null as ToolRunState,
  );

  // A saved run joins the open session (or starts one) and moves it to the top of the list.
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!state?.ok || !state.runId || !state.sessionId || handled.current === state.runId) return;
    handled.current = state.runId;
    const { sessionId: savedId, runId, ...output } = state;
    const run: SavedRun = { id: runId, topic: state.topic ?? "", inputs: {}, output, createdAt: new Date() };
    setRuns((rows) => (savedId === sessionId ? [run, ...rows] : [run]));
    setSessionId(savedId);
    syncSessionParam(savedId);
    setSessions((rows) => {
      const existing = rows.find((row) => row.id === savedId);
      const summary: ToolSessionSummary = {
        id: savedId,
        tool: slug,
        title: existing?.title ?? (run.topic.split("\n")[0]?.slice(0, 60) || "New session"),
        preview: run.topic,
        runCount: (existing?.runCount ?? 0) + 1,
        updatedAt: new Date(),
      };
      return [summary, ...rows.filter((row) => row.id !== savedId)];
    });
  }, [state, sessionId, slug]);

  function newSession() {
    setSessionId(null);
    setRuns([]);
    setTopic("");
    setNotes("");
    setSourceUrl("");
    setNotesOpen(false);
    setLinkOpen(false);
    setRailOpen(false);
    syncSessionParam(null);
  }

  async function selectSession(id: string) {
    setRailOpen(false);
    if (id === sessionId) return;
    setSwitching(true);
    try {
      const rows = await openToolChat(id);
      setRuns(rows);
      setSessionId(rows.length > 0 ? id : null);
      setTopic(rows[0]?.topic ?? "");
      const inputs = rows[0]?.inputs ?? {};
      setNotes(String(inputs.notes ?? ""));
      setNotesOpen(Boolean(inputs.notes));
      setSourceUrl(String(inputs.sourceUrl ?? ""));
      setLinkOpen(Boolean(inputs.sourceUrl));
      setResearch(researchFromInputs(inputs));
      syncSessionParam(rows.length > 0 ? id : null);
    } finally {
      setSwitching(false);
    }
  }

  async function renameSession(id: string, title: string) {
    const ok = await renameToolChat(id, title);
    if (ok) setSessions((rows) => rows.map((row) => (row.id === id ? { ...row, title: title.trim().slice(0, 60) } : row)));
    return ok;
  }

  async function deleteSession(id: string) {
    const ok = await deleteToolChat(id);
    if (ok) {
      setSessions((rows) => rows.filter((row) => row.id !== id));
      if (id === sessionId) newSession();
    }
    return ok;
  }

  const searchSessions = useCallback(
    async (query: string) => toItems(await listToolChats(slug, query)),
    [slug],
  );

  const bestOffer = state?.best !== undefined ? state.best : best;

  // Signed-in results come from the saved runs; guests only see the live result.
  const live = state?.ok && !pending ? state : null;
  const shownRuns: SavedRun[] =
    runs.length > 0
      ? runs
      : live && !live.runId
        ? [{ id: "live", topic: live.topic ?? "", inputs: {}, output: live, createdAt: new Date() }]
        : [];

  const composerField = (
    <>
      <label className="sr-only" htmlFor="tool-topic">
        What do you want to make?
      </label>
      <textarea
        id="tool-topic"
        name="topic"
        className="idea-input"
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
        }}
        required
        minLength={3}
        rows={3}
        placeholder={PLACEHOLDERS[slug]}
      />
      {notesOpen || linkOpen ? (
        <div className="composer-inline">
          {linkOpen ? (
            <div className="inline-row">
              <input
                name="sourceUrl"
                aria-label="Link"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="Paste a link or YouTube URL"
                autoFocus={!sourceUrl}
              />
              <button type="button" className="inline-x" aria-label="Remove link" onClick={() => { setSourceUrl(""); setLinkOpen(false); }}>
                ×
              </button>
            </div>
          ) : null}
          {notesOpen ? (
            <div className="inline-row">
              <textarea
                name="notes"
                aria-label="Notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder={NOTES_PLACEHOLDER[slug]}
                autoFocus={!notes}
              />
              <button type="button" className="inline-x" aria-label="Remove notes" onClick={() => { setNotes(""); setNotesOpen(false); }}>
                ×
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {research ? (
        <>
          <input type="hidden" name="researchRunId" value={research.runId} />
          <input type="hidden" name="researchTopic" value={research.topic.slice(0, 300)} />
        </>
      ) : null}
      <input type="hidden" name="channelMemory" value={memory ? "on" : "off"} />
      <input type="hidden" name="identityOn" value={identity ? "on" : "off"} />
      <div className="composer-bar">
        <div className="composer-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="icon-btn"
            aria-label="Add context"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls="tool-menu"
            onClick={() => {
              setMenuOpen(!menuOpen);
              setMenuView("main");
            }}
          >
            <PlusIcon />
          </button>
          <div id="tool-menu" className="composer-menu" role="menu" hidden={!menuOpen}>
            {context && menuView === "channels" ? (
              <ChannelContextPanel context={channelContext} onBack={() => setMenuView("main")} onDone={() => setMenuOpen(false)} signedIn={signedIn} />
            ) : null}
            <div hidden={menuView !== "main"}>
            <MenuItem icon="note" label={NOTES_LABEL[slug]} onClick={() => { setNotesOpen(true); setMenuOpen(false); }} />
            <MenuItem icon="link" label="Add a link" onClick={() => { setLinkOpen(true); setMenuOpen(false); }} />
            {context ? <ChannelContextMenuRow context={channelContext} onOpen={() => setMenuView("channels")} /> : null}
            <hr />
            <MenuToggle icon="memory" label="Memory" hint={MENU_HINTS.memory} checked={memory} onClick={() => setMemory(!memory)} />
            <MenuToggle icon="identity" label="Identity" hint={MENU_HINTS.identity} checked={identity} onClick={() => setIdentity(!identity)} />
            {signedIn ? <BestMenuItem offer={bestOffer} on={bestOn} onChange={setBestOn} /> : null}
            </div>
          </div>
        </div>
        {context ? <ChannelContextFields context={channelContext} /> : null}
        {context ? <ChannelContextChip context={channelContext} /> : null}
        {research ? (
          <span className="pill rt-attached" title={research.topic}>
            <span className="rt-attached-label">Research · {research.topic.split("\n")[0]}</span>
            <button type="button" aria-label="Remove research" onClick={() => setResearch(null)}>
              ×
            </button>
          </span>
        ) : null}
        {control === "length" ? (
          <label className="pill">
            <select name="lengthKey" value={lengthKey} onChange={(e) => setLengthKey(e.target.value)} aria-label="Script length">
              <option value="auto">Auto length</option>
              <optgroup label="Shorts">
                {LENGTH_PRESETS.filter((x) => x.format === "short").map((x) => (
                  <option key={x.key} value={x.key}>Short · {x.label}</option>
                ))}
              </optgroup>
              <optgroup label="Long-form">
                {LENGTH_PRESETS.filter((x) => x.format === "long").map((x) => (
                  <option key={x.key} value={x.key}>Long · {x.label}</option>
                ))}
              </optgroup>
            </select>
            <span aria-hidden="true">▾</span>
          </label>
        ) : control === "format" ? (
          <label className="pill">
            <select name="format" value={format} onChange={(e) => setFormat(e.target.value)} aria-label="Format">
              <option value="auto">Any format</option>
              <option value="long">Long-form</option>
              <option value="short">Shorts</option>
            </select>
            <span aria-hidden="true">▾</span>
          </label>
        ) : null}
        {!memory ? (
          <button type="button" className="pill pill-warn" onClick={() => setMemory(true)}>Memory off</button>
        ) : null}
        {!identity ? (
          <button type="button" className="pill pill-warn" onClick={() => setIdentity(true)}>Identity off</button>
        ) : null}
        {signedIn ? <BestChip offer={bestOffer} on={bestOn} onChange={setBestOn} /> : null}
        {signedIn ? (
          <button disabled={pending || topic.trim().length < 3} className="btn-primary">
            {pending ? "Working…" : RUN_LABEL[slug]} {pending ? null : <span aria-hidden="true">→</span>}
          </button>
        ) : (
          <button formNoValidate className="btn-primary">
            Sign in to run {tool.title} →
          </button>
        )}
      </div>
    </>
  );

  const main = (
    <div className="space-y-8 min-w-0">
      {head}
      {signedIn ? (
        <form action={formAction} className="composer tool-composer">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="sessionId" value={sessionId ?? ""} />
          {composerField}
          {state?.error ? (
            <p role="alert" className="text-sm text-[var(--accent-red)]">
              {state.error}
            </p>
          ) : null}
        </form>
      ) : (
        <form action={signInWithGoogle} className="composer tool-composer">
          {composerField}
        </form>
      )}

      {shownRuns.length > 0 || pending ? null : (
        <div className="composer-prompts tool-prompts" aria-label="Examples">
          {EXAMPLES[slug].map((example) => (
            <button key={example} type="button" onClick={() => setTopic(example)}>
              {example}
            </button>
          ))}
        </div>
      )}

      {pending && slug === "research" ? (
        <div className="rt-loading" role="status">
          <span className="rt-loading-dot" aria-hidden="true" />
          <p>
            <strong>Teal is researching.</strong> Searching the web, reading the sources and writing it up takes a minute or two.
          </p>
        </div>
      ) : pending || switching ? (
        <div className="tool-skeleton" aria-hidden="true">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : null}

      {!switching
        ? shownRuns.map((run, index) =>
            index === 0 && !pending ? (
              <ToolResult key={run.id} slug={slug} output={run.output} runId={run.id === "live" ? null : run.id} />
            ) : (
              <details key={run.id} className="tool-earlier">
                <summary>
                  <span>{run.topic}</span>
                  <time dateTime={new Date(run.createdAt).toISOString()} suppressHydrationWarning>{relativeTime(run.createdAt)}</time>
                </summary>
                <ToolResult slug={slug} output={run.output} runId={run.id === "live" ? null : run.id} />
              </details>
            ),
          )
        : null}
    </div>
  );

  if (!signedIn) return main;

  return (
    <div className={`tool-layout${railOpen ? " rail-open" : ""}`}>
      <button
        type="button"
        className="tool-rail-toggle pill"
        aria-expanded={railOpen}
        onClick={() => setRailOpen(!railOpen)}
      >
        {railOpen ? "Hide sessions" : `Sessions${sessions.length ? ` · ${sessions.length}` : ""}`}
      </button>
      <SessionList
        items={toItems(sessions)}
        activeId={sessionId}
        newLabel="New session"
        label="Past sessions"
        onNew={newSession}
        onSelect={(id) => void selectSession(id)}
        onRename={renameSession}
        onDelete={deleteSession}
        onSearch={searchSessions}
      />
      {main}
    </div>
  );
}

function ToolResult({
  slug,
  output,
  runId,
}: {
  slug: ToolSlug;
  output: ToolRunOutput;
  /** Null for a result that was not saved. */
  runId: string | null;
}) {
  const tool = TOOLS[slug];
  if (slug === "research" && output.research) {
    return <ResearchReport report={output.research} idPrefix={`r-${runId ?? "live"}`} runId={runId} />;
  }
  const fromResearch = output.fromResearch ? (
    <p className="rt-from">
      Written from your research: <strong>{output.fromResearch.topic.split("\n")[0]}</strong>
    </p>
  ) : null;
  if (slug === "packaging") {
    return (
      <>
        {fromResearch}
        <ToolThumbnailResult output={output} />
      </>
    );
  }
  return (
    <div className="stage">
      <div className="stage-head">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold">Result</h2>
          {output.mode === "templates" ? <span className="status-pill">Template draft</span> : null}
        </div>
        <CopyButton text={toolResultText(output)} label="Copy result" />
      </div>
      {fromResearch}
      {tool.engine === "package" && output.packages ? (
        <PackageResults packages={output.packages} />
      ) : null}
      {tool.engine === "script" && output.sections ? <ScriptResults sections={output.sections} /> : null}
      {tool.engine === "broll" && output.moments ? <BrollResults moments={output.moments} /> : null}
      {tool.engine === "kit" && output.kit ? <MetadataResults kit={output.kit} /> : null}

      <form action={startVideoFromTool} className="tool-handoff">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="topic" value={output.topic ?? ""} />
        <p>
          <strong>Like it?</strong> Turn it into a full Video.
        </p>
        <button className="btn-secondary">
          Produce a Video →
        </button>
      </form>
    </div>
  );
}

function researchFromInputs(inputs: Record<string, unknown>): { runId: string; topic: string } | null {
  const runId = typeof inputs.researchRunId === "string" ? inputs.researchRunId : "";
  return runId ? { runId, topic: typeof inputs.researchTopic === "string" ? inputs.researchTopic : "Research" } : null;
}

// Only what changes the result: a thumbnail is always 16:9, so Thumbnails asks nothing.
const TOOL_CONTROL: Record<ToolSlug, "length" | "format" | null> = {
  ideas: "format",
  research: null,
  packaging: null,
  script: "length",
  broll: null,
  metadata: "format",
};

const RUN_LABEL: Record<ToolSlug, string> = {
  ideas: "Find ideas",
  research: "Research it",
  packaging: "Make thumbnail",
  script: "Write script",
  broll: "Plan shots",
  metadata: "Write metadata",
};

const NOTES_LABEL: Record<ToolSlug, string> = {
  ideas: "Add notes",
  research: "What you want to find out",
  packaging: "Describe the look",
  script: "Paste a draft or notes",
  broll: "Paste the script",
  metadata: "Paste the script",
};

const NOTES_PLACEHOLDER: Record<ToolSlug, string> = {
  ideas: "What your audience keeps asking, angles you like…",
  research: "Questions you need answered, what you already know, claims to check…",
  packaging: "The payoff, the key moment, the look you want",
  script: "Your draft, facts, or talking points",
  broll: "The script or the moments you want covered",
  metadata: "The script or an outline, for chapters and description",
};

const PLACEHOLDERS: Record<ToolSlug, string> = {
  ideas: "A topic you care about…",
  research: "A topic or a question you want to understand before you film…",
  packaging: "What’s the video about? Paste your title if you have one",
  script: "An idea, or paste a draft to tighten…",
  broll: "Describe the scene or moment…",
  metadata: "What’s the video about?",
};

const EXAMPLES: Record<ToolSlug, string[]> = {
  ideas: ["Chess openings for beginners", "Stoicism for busy people"],
  research: ["Why did Kodak go bankrupt?", "Is intermittent fasting backed by science?"],
  packaging: ["Why the French Defense isn’t boring", "5 habits from ancient philosophers"],
  script: ["Explain the Sicilian in 60 seconds", "My first year on YouTube"],
  broll: ["Explaining a chess tactic on a board", "A calm morning routine"],
  metadata: ["Beginner chess tactics, 12 minutes", "Stoicism explained simply"],
};

function PackageResults({ packages }: { packages: PackageDraft[] }) {
  return (
    <ul className="packaging-options">
      {packages.map((item) => (
        <li key={item.slot} className={`pkg-card${item.recommended ? " is-chosen" : ""}`}>
          <div className="pkg-head">
            <span className="pkg-slot">
              {item.slot.toUpperCase()} · {item.job}
            </span>
            {item.recommended ? <span className="pkg-rec">★ Top pick</span> : null}
          </div>
          <h3 className="pkg-title">{item.title}</h3>
          {item.why ? (
            <details className="pkg-why">
              <summary>Why this works</summary>
              <p>{trimWhy(item.why)}</p>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Thumbnails tool: one thumbnail, nothing else. */
function ToolThumbnailResult({ output }: { output: ToolRunOutput }) {
  const url = output.thumbnail?.url;
  if (url) {
    return (
      <a className="tool-one-thumb" href={url} target="_blank" rel="noreferrer" aria-label="Open the thumbnail full size">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Thumbnail" />
      </a>
    );
  }
  return (
    <div className="tool-one-thumb is-empty" role="status">
      <p>{output.thumbnail?.note ?? "Thumbnail images are unavailable right now."}</p>
    </div>
  );
}

function ScriptResults({ sections }: { sections: SectionDraft[] }) {
  const ordered = sections.slice().sort((a, b) => a.idx - b.idx);
  return (
    <ol className="manuscript">
      {ordered.map((section, i) => (
        <li key={section.idx} className="beat">
          <span className="beat-no" aria-hidden="true">
            {String(i + 1).padStart(2, "0")}
          </span>
          <div className="beat-body">
            <div className="beat-head">
              <div>
                <h3>{section.title}</h3>
                <p>
                  {section.startLabel} · {formatEst(section.estS)}
                </p>
              </div>
            </div>
            <p className="manuscript-copy beat-copy">{section.fullScript}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function MetadataResults({ kit }: { kit: KitPack }) {
  return (
    <div className="copy-deck">
      <section className="copy-block">
        <div className="copy-head">
          <h3>Title</h3>
          <CopyButton text={kit.title} label="Copy title" />
        </div>
        <p className="copy-title">{kit.title}</p>
      </section>
      <section className="copy-block">
        <div className="copy-head">
          <h3>Description</h3>
          <CopyButton text={kit.description} label="Copy description" />
        </div>
        <pre className="copy-pre">{kit.description}</pre>
      </section>
      {kit.chapters && !kit.description.includes(kit.chapters) ? (
        <section className="copy-block">
          <div className="copy-head">
            <h3>Chapters</h3>
            <CopyButton text={kit.chapters} label="Copy chapters" />
          </div>
          <pre className="copy-pre">{kit.chapters}</pre>
        </section>
      ) : null}
      {kit.tags.length ? (
        <section className="copy-block">
          <div className="copy-head">
            <h3>Tags</h3>
            <CopyButton text={kit.tags.join(", ")} label="Copy tags" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {kit.tags.map((tag) => (
              <span key={tag} className="id-tag">
                {tag}
              </span>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function BrollResults({ moments }: { moments: BrollDraft[] }) {
  return (
    <ul className="shot-list">
      {moments.map((moment, index) => (
        <li key={`${moment.sectionIdx}-${moment.title}-${index}`}>
          <span className={`shot-kind${moment.kind === "film" ? "" : " is-gen"}`}>
            {moment.kind === "film" ? "You film" : "Generate"}
          </span>
          <div className="min-w-0">
            <h4>{moment.title}</h4>
            <p>{moment.prompt}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function toolResultText(state: ToolRunOutput): string {
  if (state.research) return researchReportText(state.research);
  if (state.sections)
    return state.sections
      .map((s) => `${s.title}\n${s.fullScript}`)
      .join("\n\n");
  if (state.kit)
    return [
      state.kit.title,
      state.kit.description,
      state.kit.tags.join(", "),
    ]
      .filter(Boolean)
      .join("\n\n");
  if (state.moments)
    return state.moments.map((m) => `${m.title}\n${m.prompt}`).join("\n\n");
  return (state.packages ?? [])
    .map((p) => {
      const thumb = state.thumbnails?.find((t) => t.slot === p.slot);
      return `${p.title}\n${p.why}${thumb ? `\n${thumb.textOnThumb}\n${thumb.composition}` : ""}`;
    })
    .join("\n\n");
}
