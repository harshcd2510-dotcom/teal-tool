import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav, AppShell } from "@/components/app-nav";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ToolIcon, TOOL_TINT } from "@/components/tool-icon";
import { ToolRun } from "@/components/tool-run";
import { getDb } from "@/lib/db";
import { loadContextChipOptions, type ContextChipOptions } from "@/lib/reference-library/context-pack";
import { isToolSlug, legacyToolRedirect, TOOLS } from "@/lib/tools";
import type { ToolRunOutput } from "@/app/tools/actions";
import { withToolThumbUrl } from "@/lib/tool-sessions/tool-thumb";
import { toolBestOffer } from "@/lib/tool-sessions/tool-best";
import type { BestOffer } from "@/lib/llm/route-table";
import {
  listToolSessions,
  loadToolRun,
  loadToolSession,
  type ToolSessionRecord,
  type ToolSessionSummary,
} from "@/lib/tool-sessions/store";

// Server actions on this page share its limit. A Research run is three web searches (≤ 45 s, together)
// and then two model calls (≤ 110 s, together); Script and Thumbnails also run long.
export const maxDuration = 300;

export default async function ToolPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ topic?: string; session?: string; research?: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;
  if (userId && !process.env.DATABASE_URL) redirect("/");

  const { slug } = await params;
  const redirected = legacyToolRedirect(slug);
  if (redirected) redirect(`/tools/${redirected}`);
  if (!isToolSlug(slug)) notFound();
  const tool = TOOLS[slug];
  const { topic, session: sessionParam, research: researchParam } = await searchParams;
  const initialTopic = typeof topic === "string" ? topic.slice(0, 500) : "";

  let sessions: ToolSessionSummary[] = [];
  let openSession: ToolSessionRecord<ToolRunOutput> | null = null;
  let context: ContextChipOptions | null = null;
  let best: BestOffer | null = null;
  let attachedResearch: { runId: string; topic: string } | null = null;
  if (userId) {
    const sessionId = typeof sessionParam === "string" && !initialTopic ? sessionParam.slice(0, 64) : "";
    [sessions, openSession, context, best] = await Promise.all([
      listToolSessions({ userId, tool: slug, limit: 100 }),
      sessionId ? loadToolSession<ToolRunOutput>({ userId, sessionId }) : null,
      loadContextChipOptions(getDb(), userId),
      toolBestOffer(userId, slug).catch(() => null),
    ]);
    // Another tool's session: open that tool instead.
    if (openSession && openSession.tool !== slug) redirect(`/tools/${openSession.tool}?session=${openSession.id}`);
    // "Use this research" (`?research=<run>`): the creator's own Research run rides along.
    if (slug !== "research" && typeof researchParam === "string" && researchParam) {
      const run = await loadToolRun<ToolRunOutput>({ userId, runId: researchParam.slice(0, 64), tool: "research" });
      if (run?.output.research) attachedResearch = { runId: run.id, topic: run.output.research.topic };
    }
  }

  const openRuns = await Promise.all(
    (openSession?.runs ?? []).map(async (run) => ({ ...run, output: await withToolThumbUrl(run.output) })),
  );

  return (
    <>
      <AppNav current="tools" />
      <AppShell>
        <main className="app-page space-y-6">
          <Breadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: "Tools", href: "/tools" },
              { label: tool.title },
            ]}
          />
          <div className={userId ? "tool-stage has-sessions" : "tool-stage"}>
            <ToolRun
              key={openSession?.id ?? attachedResearch?.runId ?? "new"}
              slug={slug}
              signedIn={Boolean(userId)}
              initialTopic={initialTopic}
              sessions={sessions}
              initialSessionId={openSession?.id ?? null}
              initialRuns={openRuns}
              context={context}
              best={best}
              attachedResearch={attachedResearch}
              head={
                <header className="tool-head">
                  <span className={`tool-icon ${TOOL_TINT[slug]}`}>
                    <ToolIcon slug={slug} />
                  </span>
                  <div>
                    <h1>{tool.title}</h1>
                    <p className="page-sub">{tool.subtitle}</p>
                  </div>
                </header>
              }
            />
          </div>
        </main>
      </AppShell>
    </>
  );
}
