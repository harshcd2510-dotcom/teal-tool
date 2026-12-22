"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { parseMemoryOn } from "@/lib/videos/production-package";
import { answerDoctorQuestion } from "@/lib/channel-doctor/answer";
import { completeDoctorAsk } from "@/lib/channel-doctor/complete";
import { loadDoctorSurface } from "@/lib/channel-doctor/context";
import { parseContextSelection } from "@/lib/reference-library/context-chip";
import { loadContextPack } from "@/lib/reference-library/context-pack";
import { DOCTOR_PROMPT_MAX, EMPTY_QUESTION } from "@/lib/channel-doctor/copy";
import { attachmentsBrief, collectDoctorFiles, readDoctorAttachments } from "@/lib/channel-doctor/attachments";
import {
  appendDoctorTurn,
  deleteDoctorThread,
  listDoctorMessages,
  listDoctorThreads,
  renameDoctorThread,
} from "@/lib/channel-doctor/store";
import { labLabel, labModelById } from "@/lib/llm/models";
import { modelLabEnabled, runWithLabModel, type LabAnswer } from "@/lib/llm/model-lab";
import { identityNote } from "@/lib/identity/note";
import type { DoctorMessageRecord, DoctorThreadSummary } from "@/lib/channel-doctor/types";
import { meteredAction } from "@/lib/metering/session";
import { bestOffer, bestRefusalMessage, runBest } from "@/lib/llm/best";
import type { BestOffer } from "@/lib/llm/route-table";

export type DoctorAskState = {
  error?: string;
  messages?: DoctorMessageRecord[];
  /** Fresh Best offer after a Best ask (the balance moved). */
  best?: BestOffer;
} | null;

/** "GPT-6 Luna · 8.4s", or why the template answered instead. */
function labTag(turn: { usedLlm: boolean; model?: string }, answers: LabAnswer[], ms: number): string {
  const last = answers.at(-1);
  const who = last ? (last.labId ? labLabel(last.labId) : `Auto · ${last.model}`) : null;
  const failed = answers.find((answer) => answer.labError)?.labError;
  const parts = [
    turn.usedLlm && who ? who : turn.model ?? (who ? `${who} → template` : "template"),
    `${(ms / 1000).toFixed(1)}s`,
    failed ? `fell back: ${failed}` : null,
    !turn.usedLlm && who && turn.model ? `by ${who}` : null,
  ];
  return parts.filter(Boolean).join(" · ").slice(0, 300);
}

export async function askChannelDoctor(...args: Parameters<typeof askChannelDoctorImpl>): ReturnType<typeof askChannelDoctorImpl> {
  return meteredAction(() => askChannelDoctorImpl(...args), (error) => ({ error }));
}

async function askChannelDoctorImpl(
  _prev: DoctorAskState,
  formData: FormData,
): Promise<NonNullable<DoctorAskState>> {
  void _prev;
  const session = await auth();
  if (!session?.user?.id) {
    return { error: "Sign in first." };
  }
  if (!process.env.DATABASE_URL) {
    return { error: "Database is not configured." };
  }

  const question = String(formData.get("question") ?? "").trim().slice(0, DOCTOR_PROMPT_MAX);
  const memoryOn = parseMemoryOn(formData.get("memory"));
  if (!question) {
    return { error: EMPTY_QUESTION };
  }

  // Attached files are read for this answer only and never stored.
  const read = await readDoctorAttachments(collectDoctorFiles(formData));
  if (read.error) return { error: read.error };
  const attached = read.attachments;
  // The saved question names its files, so the thread shows what Channel Doctor read.
  const shownQuestion = attached.length
    ? `${question}\n\n📎 ${attached.map((file) => file.filename).join(", ")}`
    : question;

  // "" = a new chat; an id continues that chat (a stale id quietly starts a new one).
  const threadId = String(formData.get("threadId") ?? "").trim() || null;
  const surface = await loadDoctorSurface(session.user.id, { memoryOn, threadId });
  const identity = surface.hasChannel || surface.publicBrief ? await identityNote(session.user.id) : undefined;
  // Context chip: up to 5 channels and 12 videos the creator picked for this question (public data).
  const pack = await loadContextPack(getDb(), session.user.id, parseContextSelection(formData), question);
  // Model Lab: "Ask again with…" sends a one-off model; otherwise the lab-wide pick applies.
  const picked = String(formData.get("model") ?? "");
  const lab = modelLabEnabled();
  const started = Date.now();
  const userId = session.user.id;
  const wantsBest = String(formData.get("best") ?? "") === "1";
  const ask = () => runWithLabModel(
    lab && labModelById(picked) ? picked : undefined,
    () =>
      answerDoctorQuestion({
        hasChannel: surface.hasChannel,
        memoryOn,
        bundle: surface.bundle,
        catalog: surface.catalog,
        learnFromNonPublic: surface.learnFromNonPublic,
        question,
        history: surface.messages.map((message) => ({ role: message.role, body: message.body })),
        identity,
        channelTitle: surface.channelTitle ?? surface.publicChannelTitle,
        publicBrief: surface.publicBrief,
        contextBrief: pack.brief || null,
        attachmentBrief: attachmentsBrief(attached) || null,
        completeAsk: completeDoctorAsk,
      }),
  );
  // Best · 5: a strategy answer is one main piece. Charged only when the Best reply reached the chat.
  let ran: Awaited<ReturnType<typeof ask>>;
  if (wantsBest) {
    const best = await runBest({ userId, size: "main", reason: "best:doctor" }, ask, {
      delivered: (value) => value.result.usedLlm,
    });
    if (!best.ok) return { error: bestRefusalMessage(best.refused), best: await bestOffer(userId, "main") };
    ran = best.value;
  } else {
    ran = await ask();
  }
  const { result: answered, answers } = ran;
  const turn = lab ? { ...answered, model: labTag(answered, answers, Date.now() - started) } : answered;

  const messages = await appendDoctorTurn({
    userId: session.user.id,
    channelId: surface.channelId,
    threadId,
    question: shownQuestion,
    turn,
    memoryOn,
  });
  revalidatePath("/");
  revalidatePath("/work");
  return { messages, ...(wantsBest ? { best: await bestOffer(userId, "main") } : {}) };
}

/** The creator's chat scope: their connected channel, or null (chats saved before connecting). */
async function ownedChannelId(): Promise<{ userId: string; channelId: string | null } | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !process.env.DATABASE_URL) return null;
  const [channel] = await getDb()
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);
  return { userId, channelId: channel?.id ?? null };
}

/** Past Channel Doctor chats for the session list; `query` searches titles and messages. */
export async function listDoctorChats(query = ""): Promise<DoctorThreadSummary[]> {
  const owner = await ownedChannelId();
  if (!owner) return [];
  return listDoctorThreads({ ...owner, query: String(query).slice(0, 100), limit: 100 });
}

/** Messages of one chat; an unknown id comes back empty so the screen shows a new chat. */
export async function openDoctorChat(threadId: string): Promise<DoctorMessageRecord[]> {
  const owner = await ownedChannelId();
  if (!owner || !threadId) return [];
  return listDoctorMessages({ ...owner, threadId: String(threadId) });
}

export async function renameDoctorChat(threadId: string, title: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user?.id || !process.env.DATABASE_URL) return false;
  const ok = await renameDoctorThread({ userId: session.user.id, threadId: String(threadId), title: String(title) });
  if (ok) revalidatePath("/work");
  return ok;
}

export async function deleteDoctorChat(threadId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user?.id || !process.env.DATABASE_URL) return false;
  const ok = await deleteDoctorThread({ userId: session.user.id, threadId: String(threadId) });
  if (ok) revalidatePath("/work");
  return ok;
}
