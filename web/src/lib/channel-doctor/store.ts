import { and, asc, desc, eq, ilike, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { getDb, schema } from "../db/index.ts";
import {
  DOCTOR_PROMPT_MAX,
  DOCTOR_ANSWER_MAX,
  DOCTOR_THREAD_MESSAGE_CAP,
  DOCTOR_THREADS_PER_CHANNEL,
} from "./copy.ts";
import { doctorThreadTitle, previewLine } from "./titles.ts";

export { doctorThreadTitle, previewLine };
import { ChannelDoctorError } from "./errors.ts";
import type {
  DoctorMessageRecord,
  DoctorQuestionClass,
  DoctorThreadRecord,
  DoctorThreadSummary,
  DoctorTurn,
} from "./types.ts";

export type DoctorDb = PgDatabase<
  PgQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

function dbOf(db?: DoctorDb): DoctorDb {
  return db ?? getDb();
}

function asClaimIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, 24);
}

function toMessage(row: typeof schema.doctorMessages.$inferSelect): DoctorMessageRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    role: row.role === "user" ? "user" : "doctor",
    body: row.body,
    questionClass: row.questionClass as DoctorQuestionClass,
    claimIds: asClaimIds(row.claimIds),
    memoryOn: row.memoryOn,
    model: row.model ?? null,
    createdAt: row.createdAt,
  };
}

/** `channelId` null = chats saved before YouTube was connected (public profile); nothing to check. */
async function requireOwnedChannel(db: DoctorDb, userId: string, channelId: string | null) {
  if (channelId === null) return null;
  const [channel] = await db
    .select({ id: schema.channels.id, userId: schema.channels.userId })
    .from(schema.channels)
    .where(and(eq(schema.channels.id, channelId), eq(schema.channels.userId, userId)))
    .limit(1);
  if (!channel) throw new ChannelDoctorError("Channel not found.", "not_found");
  return channel;
}

type ThreadRow = typeof schema.doctorThreads.$inferSelect;

/**
 * The chats a creator sees. Not connected: their unconnected chats (null channel). Connected: the
 * channel's chats plus the ones from before they connected, so nothing disappears on connect.
 */
function chatScope(userId: string, channelId: string | null) {
  return and(
    eq(schema.doctorThreads.userId, userId),
    channelId === null
      ? isNull(schema.doctorThreads.channelId)
      : or(eq(schema.doctorThreads.channelId, channelId), isNull(schema.doctorThreads.channelId)),
  );
}

/**
 * The thread a Doctor call works on. `threadId` string = that owned thread (null if unknown / not
 * yours / other channel); `undefined` = the most recently active thread.
 */
async function findThread(
  conn: DoctorDb,
  input: { userId: string; channelId: string | null; threadId?: string | null },
): Promise<ThreadRow | null> {
  if (input.threadId === null) return null;
  const owned = chatScope(input.userId, input.channelId);
  const [row] = await conn
    .select()
    .from(schema.doctorThreads)
    .where(input.threadId ? and(owned, eq(schema.doctorThreads.id, input.threadId)) : owned)
    .orderBy(desc(schema.doctorThreads.updatedAt))
    .limit(1);
  return row ?? null;
}

async function messagesOf(conn: DoctorDb, threadId: string): Promise<DoctorMessageRecord[]> {
  const rows = await conn
    .select()
    .from(schema.doctorMessages)
    .where(eq(schema.doctorMessages.threadId, threadId))
    // A question and its answer share one insert (same created_at): the question comes first.
    .orderBy(
      asc(schema.doctorMessages.createdAt),
      sql`case when ${schema.doctorMessages.role} = 'user' then 0 else 1 end`,
    );
  return rows.map(toMessage);
}

/** Messages of one chat. No `threadId` = the latest chat; an unknown id = empty (new chat). */
export async function listDoctorMessages(
  input: { userId: string; channelId: string | null; threadId?: string | null },
  db?: DoctorDb,
): Promise<DoctorMessageRecord[]> {
  const conn = dbOf(db);
  await requireOwnedChannel(conn, input.userId, input.channelId);
  const thread = await findThread(conn, input);
  return thread ? messagesOf(conn, thread.id) : [];
}

export async function loadDoctorThread(
  input: { userId: string; channelId: string | null; threadId?: string | null },
  db?: DoctorDb,
): Promise<DoctorThreadRecord | null> {
  const conn = dbOf(db);
  await requireOwnedChannel(conn, input.userId, input.channelId);
  const thread = await findThread(conn, input);
  if (!thread) return null;
  return {
    id: thread.id,
    userId: thread.userId,
    channelId: thread.channelId,
    title: thread.title,
    messages: await messagesOf(conn, thread.id),
  };
}

/**
 * Past chats for the session list, newest first. `query` matches titles and message text.
 * `channelId` omitted = every chat of the creator (My Work); a string or null = that chat scope.
 */
export async function listDoctorThreads(
  input: { userId: string; channelId?: string | null; query?: string; limit?: number },
  db?: DoctorDb,
): Promise<DoctorThreadSummary[]> {
  const conn = dbOf(db);
  const query = input.query?.trim().slice(0, 100);
  const pattern = query ? `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const matching = pattern
    ? or(
        ilike(schema.doctorThreads.title, pattern),
        inArray(
          schema.doctorThreads.id,
          conn
            .select({ id: schema.doctorMessages.threadId })
            .from(schema.doctorMessages)
            .where(ilike(schema.doctorMessages.body, pattern)),
        ),
      )
    : undefined;
  const rows = await conn
    .select({
      id: schema.doctorThreads.id,
      channelId: schema.doctorThreads.channelId,
      title: schema.doctorThreads.title,
      updatedAt: schema.doctorThreads.updatedAt,
      // Spelled out: Drizzle leaves single-table columns unqualified, which breaks the correlation.
      preview: sql<string | null>`(
        select left(m."body", 160) from "doctor_messages" m
        where m."thread_id" = "doctor_threads"."id" and m."role" = 'doctor'
        order by m."created_at" desc limit 1
      )`,
    })
    .from(schema.doctorThreads)
    .where(
      and(
        input.channelId === undefined
          ? eq(schema.doctorThreads.userId, input.userId)
          : chatScope(input.userId, input.channelId),
        matching,
      ),
    )
    .orderBy(desc(schema.doctorThreads.updatedAt))
    .limit(Math.min(Math.max(input.limit ?? 50, 1), 200));
  return rows
    .filter((row) => row.preview !== null)
    .map((row) => ({
      id: row.id,
      channelId: row.channelId,
      title: row.title?.trim() || "New chat",
      preview: previewLine(row.preview ?? ""),
      updatedAt: row.updatedAt,
    }));
}

async function createThread(
  conn: DoctorDb,
  input: { userId: string; channelId: string | null; title: string },
): Promise<ThreadRow> {
  const [created] = await conn
    .insert(schema.doctorThreads)
    .values({ userId: input.userId, channelId: input.channelId, title: input.title || null })
    .returning();
  if (!created) throw new ChannelDoctorError("Could not open Channel Doctor.", "unconfigured");
  const keep = conn
    .select({ id: schema.doctorThreads.id })
    .from(schema.doctorThreads)
    .where(chatScope(input.userId, input.channelId))
    .orderBy(desc(schema.doctorThreads.updatedAt))
    .limit(DOCTOR_THREADS_PER_CHANNEL);
  await conn
    .delete(schema.doctorThreads)
    .where(and(chatScope(input.userId, input.channelId), notInArray(schema.doctorThreads.id, keep)));
  return created;
}

/**
 * Save one question + answer. `threadId` null = start a new chat; a stale / foreign id also starts
 * a new chat rather than failing; `undefined` = continue the latest chat.
 * Returns the chat's messages (each carries its `threadId`).
 */
export async function appendDoctorTurn(
  input: {
    userId: string;
    /** Null: not connected; the chat is saved for the creator (Channel Doctor read the public profile). */
    channelId: string | null;
    threadId?: string | null;
    question: string;
    turn: DoctorTurn;
    memoryOn: boolean;
  },
  db?: DoctorDb,
): Promise<DoctorMessageRecord[]> {
  const conn = dbOf(db);
  await requireOwnedChannel(conn, input.userId, input.channelId);
  const question = input.question.trim().slice(0, DOCTOR_PROMPT_MAX);
  const answer = input.turn.answer.trim().slice(0, DOCTOR_ANSWER_MAX);
  const existing = await findThread(conn, input);
  if (!question || !answer) return existing ? messagesOf(conn, existing.id) : [];
  const thread =
    existing ?? (await createThread(conn, { ...input, title: doctorThreadTitle(question) }));

  await conn.insert(schema.doctorMessages).values([
    {
      threadId: thread.id,
      role: "user",
      body: question,
      questionClass: input.turn.class,
      claimIds: [],
      memoryOn: input.memoryOn,
    },
    {
      threadId: thread.id,
      role: "doctor",
      body: answer,
      questionClass: input.turn.class,
      claimIds: input.turn.claimIds,
      memoryOn: input.memoryOn,
      model: input.turn.model ?? null,
    },
  ]);
  await conn
    .update(schema.doctorThreads)
    .set({
      updatedAt: new Date(),
      ...(thread.title ? {} : { title: doctorThreadTitle(question) }),
    })
    .where(eq(schema.doctorThreads.id, thread.id));

  const messages = await messagesOf(conn, thread.id);
  if (messages.length <= DOCTOR_THREAD_MESSAGE_CAP) return messages;
  const extra = messages.slice(0, messages.length - DOCTOR_THREAD_MESSAGE_CAP);
  await conn.delete(schema.doctorMessages).where(
    inArray(
      schema.doctorMessages.id,
      extra.map((row) => row.id),
    ),
  );
  return messages.slice(-DOCTOR_THREAD_MESSAGE_CAP);
}

export async function renameDoctorThread(
  input: { userId: string; threadId: string; title: string },
  db?: DoctorDb,
): Promise<boolean> {
  const title = doctorThreadTitle(input.title);
  if (!title) return false;
  const rows = await dbOf(db)
    .update(schema.doctorThreads)
    .set({ title })
    .where(and(eq(schema.doctorThreads.id, input.threadId), eq(schema.doctorThreads.userId, input.userId)))
    .returning({ id: schema.doctorThreads.id });
  return rows.length > 0;
}

export async function deleteDoctorThread(
  input: { userId: string; threadId: string },
  db?: DoctorDb,
): Promise<boolean> {
  const rows = await dbOf(db)
    .delete(schema.doctorThreads)
    .where(and(eq(schema.doctorThreads.id, input.threadId), eq(schema.doctorThreads.userId, input.userId)))
    .returning({ id: schema.doctorThreads.id });
  return rows.length > 0;
}
