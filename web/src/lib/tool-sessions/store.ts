import { and, desc, eq, ilike, inArray, notInArray, sql } from "drizzle-orm";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { getDb, schema } from "../db/index.ts";
import { isToolSlug, type ToolSlug } from "../tools.ts";

export type ToolSessionDb = PgDatabase<
  PgQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

/** Newest runs kept per session, and sessions kept per creator per tool. */
export const TOOL_RUNS_PER_SESSION = 20;
export const TOOL_SESSIONS_PER_TOOL = 100;
export const TOOL_TITLE_MAX = 60;

export type ToolSessionSummary = {
  id: string;
  tool: ToolSlug;
  title: string;
  /** Topic of the newest run. */
  preview: string;
  runCount: number;
  updatedAt: Date;
};

export type ToolRunRecord<Output = unknown> = {
  id: string;
  topic: string;
  inputs: Record<string, unknown>;
  output: Output;
  createdAt: Date;
};

export type ToolSessionRecord<Output = unknown> = {
  id: string;
  tool: ToolSlug;
  title: string;
  /** Newest first. */
  runs: ToolRunRecord<Output>[];
};

function dbOf(db?: ToolSessionDb): ToolSessionDb {
  return db ?? getDb();
}

export function toolSessionTitle(topic: string): string {
  const line = topic.trim().split(/\n/)[0]?.trim() ?? "";
  return line.length > TOOL_TITLE_MAX ? `${line.slice(0, TOOL_TITLE_MAX - 1).trimEnd()}…` : line;
}

async function ownedSession(conn: ToolSessionDb, userId: string, sessionId: string) {
  const [row] = await conn
    .select()
    .from(schema.toolSessions)
    .where(and(eq(schema.toolSessions.id, sessionId), eq(schema.toolSessions.userId, userId)))
    .limit(1);
  return row ?? null;
}

/**
 * Save one tool run. An owned `sessionId` of the same tool gets the run appended; null, stale or
 * foreign ids start a new session titled from the topic.
 */
export async function saveToolRun(
  input: {
    userId: string;
    channelId: string | null;
    tool: ToolSlug;
    sessionId?: string | null;
    topic: string;
    inputs: Record<string, unknown>;
    output: unknown;
  },
  db?: ToolSessionDb,
): Promise<{ sessionId: string; runId: string }> {
  const conn = dbOf(db);
  const existing = input.sessionId ? await ownedSession(conn, input.userId, input.sessionId) : null;
  let sessionId = existing && existing.tool === input.tool ? existing.id : null;
  if (!sessionId) {
    const [created] = await conn
      .insert(schema.toolSessions)
      .values({
        userId: input.userId,
        channelId: input.channelId,
        tool: input.tool,
        title: toolSessionTitle(input.topic) || "New session",
      })
      .returning({ id: schema.toolSessions.id });
    sessionId = created!.id;
    const keep = conn
      .select({ id: schema.toolSessions.id })
      .from(schema.toolSessions)
      .where(and(eq(schema.toolSessions.userId, input.userId), eq(schema.toolSessions.tool, input.tool)))
      .orderBy(desc(schema.toolSessions.updatedAt))
      .limit(TOOL_SESSIONS_PER_TOOL);
    await conn
      .delete(schema.toolSessions)
      .where(
        and(
          eq(schema.toolSessions.userId, input.userId),
          eq(schema.toolSessions.tool, input.tool),
          notInArray(schema.toolSessions.id, keep),
        ),
      );
  }

  const [run] = await conn
    .insert(schema.toolRuns)
    .values({
      sessionId,
      topic: input.topic.trim().slice(0, 2000),
      inputsJson: input.inputs,
      outputJson: input.output,
    })
    .returning({ id: schema.toolRuns.id });
  await conn
    .update(schema.toolSessions)
    .set({ updatedAt: new Date() })
    .where(eq(schema.toolSessions.id, sessionId));

  const keepRuns = conn
    .select({ id: schema.toolRuns.id })
    .from(schema.toolRuns)
    .where(eq(schema.toolRuns.sessionId, sessionId))
    .orderBy(desc(schema.toolRuns.createdAt))
    .limit(TOOL_RUNS_PER_SESSION);
  await conn
    .delete(schema.toolRuns)
    .where(and(eq(schema.toolRuns.sessionId, sessionId), notInArray(schema.toolRuns.id, keepRuns)));

  return { sessionId, runId: run!.id };
}

export async function listToolSessions(
  input: { userId: string; tool?: ToolSlug | ToolSlug[]; query?: string; limit?: number },
  db?: ToolSessionDb,
): Promise<ToolSessionSummary[]> {
  const conn = dbOf(db);
  const tools = input.tool === undefined ? null : Array.isArray(input.tool) ? input.tool : [input.tool];
  if (tools && tools.length === 0) return [];
  const query = input.query?.trim().slice(0, 100);
  const pattern = query ? `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await conn
    .select({
      id: schema.toolSessions.id,
      tool: schema.toolSessions.tool,
      title: schema.toolSessions.title,
      updatedAt: schema.toolSessions.updatedAt,
      // Spelled out: Drizzle leaves single-table columns unqualified, which breaks the correlation.
      preview: sql<string | null>`(
        select left(r."topic", 160) from "tool_runs" r
        where r."session_id" = "tool_sessions"."id"
        order by r."created_at" desc limit 1
      )`,
      runCount: sql<number>`(select count(*)::int from "tool_runs" r where r."session_id" = "tool_sessions"."id")`,
    })
    .from(schema.toolSessions)
    .where(
      and(
        eq(schema.toolSessions.userId, input.userId),
        tools ? inArray(schema.toolSessions.tool, tools) : undefined,
        pattern ? ilike(schema.toolSessions.title, pattern) : undefined,
      ),
    )
    .orderBy(desc(schema.toolSessions.updatedAt))
    .limit(Math.min(Math.max(input.limit ?? 50, 1), 200));
  return rows.flatMap((row) =>
    isToolSlug(row.tool)
      ? [
          {
            id: row.id,
            tool: row.tool,
            title: row.title,
            preview: row.preview ?? "",
            runCount: Number(row.runCount) || 0,
            updatedAt: row.updatedAt,
          },
        ]
      : [],
  );
}

export async function loadToolSession<Output = unknown>(
  input: { userId: string; sessionId: string },
  db?: ToolSessionDb,
): Promise<ToolSessionRecord<Output> | null> {
  const conn = dbOf(db);
  const session = await ownedSession(conn, input.userId, input.sessionId);
  if (!session || !isToolSlug(session.tool)) return null;
  const runs = await conn
    .select()
    .from(schema.toolRuns)
    .where(eq(schema.toolRuns.sessionId, session.id))
    .orderBy(desc(schema.toolRuns.createdAt));
  return {
    id: session.id,
    tool: session.tool,
    title: session.title,
    runs: runs.map((run) => ({
      id: run.id,
      topic: run.topic,
      inputs: (run.inputsJson ?? {}) as Record<string, unknown>,
      output: run.outputJson as Output,
      createdAt: run.createdAt,
    })),
  };
}

/** One saved run, only if its session belongs to this creator (and is of `tool`, when given). */
export async function loadToolRun<Output = unknown>(
  input: { userId: string; runId: string; tool?: ToolSlug },
  db?: ToolSessionDb,
): Promise<(ToolRunRecord<Output> & { sessionId: string; tool: ToolSlug }) | null> {
  if (!input.runId) return null;
  const [row] = await dbOf(db)
    .select({ run: schema.toolRuns, tool: schema.toolSessions.tool })
    .from(schema.toolRuns)
    .innerJoin(schema.toolSessions, eq(schema.toolSessions.id, schema.toolRuns.sessionId))
    .where(and(eq(schema.toolRuns.id, input.runId), eq(schema.toolSessions.userId, input.userId)))
    .limit(1);
  if (!row || !isToolSlug(row.tool) || (input.tool && row.tool !== input.tool)) return null;
  return {
    id: row.run.id,
    sessionId: row.run.sessionId,
    tool: row.tool,
    topic: row.run.topic,
    inputs: (row.run.inputsJson ?? {}) as Record<string, unknown>,
    output: row.run.outputJson as Output,
    createdAt: row.run.createdAt,
  };
}

export async function renameToolSession(
  input: { userId: string; sessionId: string; title: string },
  db?: ToolSessionDb,
): Promise<boolean> {
  const title = toolSessionTitle(input.title);
  if (!title) return false;
  const rows = await dbOf(db)
    .update(schema.toolSessions)
    .set({ title })
    .where(and(eq(schema.toolSessions.id, input.sessionId), eq(schema.toolSessions.userId, input.userId)))
    .returning({ id: schema.toolSessions.id });
  return rows.length > 0;
}

export async function deleteToolSession(
  input: { userId: string; sessionId: string },
  db?: ToolSessionDb,
): Promise<boolean> {
  const rows = await dbOf(db)
    .delete(schema.toolSessions)
    .where(and(eq(schema.toolSessions.id, input.sessionId), eq(schema.toolSessions.userId, input.userId)))
    .returning({ id: schema.toolSessions.id });
  return rows.length > 0;
}
