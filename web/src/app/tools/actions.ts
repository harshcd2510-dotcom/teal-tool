"use server";

import { creatorBrief } from "@/lib/engines/prompt";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import {
  clipEngine,
  identityEngine,
  kitEngine,
  packageEngine,
  researchChannelNote,
  researchDigest,
  scriptEngine,
  thumbnailEngine,
  topicResearchEngine,
} from "@/lib/engines";
import type { BrollDraft, ClipDraft, EngineContext, PackageDraft, SectionDraft, ThumbnailDraft } from "@/lib/engines";
import { parseContextSelection } from "@/lib/reference-library/context-chip";
import { loadContextPack } from "@/lib/reference-library/context-pack";
import { llmCallsAllowed, llmConfigured } from "@/lib/llm";
import { isToolSlug, TOOLS, type ToolSlug } from "@/lib/tools";
import { createCompleteCut, loadEngineContext, resolveAutoTier } from "@/lib/videos/create-cut";
import { DESK_TOPIC_MAX } from "@/lib/videos/desk-input";
import { isNextRedirect } from "@/lib/http/is-next-redirect";
import {
  deleteToolSession,
  listToolSessions,
  loadToolRun,
  loadToolSession,
  renameToolSession,
  saveToolRun,
  type ToolRunRecord,
  type ToolSessionSummary,
} from "@/lib/tool-sessions/store";
import { lengthPreset, parseLengthKey, parseMemoryOn, type KitPack } from "@/lib/videos/production-package";
import { meteredAction } from "@/lib/metering/session";
import { UsageLimitError } from "@/lib/metering/errors";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { renderToolThumbnail, withToolThumbUrl, type ToolThumbnail } from "@/lib/tool-sessions/tool-thumb";
import { toolBestOffer } from "@/lib/tool-sessions/tool-best";
import { bestRefusalMessage, runBest } from "@/lib/llm/best";
import type { BestOffer } from "@/lib/llm/route-table";
import type { TopicResearch } from "@/lib/research/topic-report";
import { researchPackFromTopicResearch, researchSourceUrls } from "@/lib/research/video-seed";
import { recoverAfterProduceFailure } from "@/lib/videos/produce-failure-recovery";

export type ToolRunState = {
  ok?: boolean;
  error?: string;
  slug?: ToolSlug;
  topic?: string;
  tier?: "instant" | "quality";
  mode?: "templates" | "llm";
  packages?: PackageDraft[];
  thumbnails?: ThumbnailDraft[];
  /** Thumbnails tool: the one rendered image (or why there is none). */
  thumbnail?: ToolThumbnail;
  sections?: SectionDraft[];
  moments?: BrollDraft[] | ClipDraft[];
  kit?: KitPack;
  /** Research tool: the full report. */
  research?: TopicResearch;
  /** Another tool run with research attached ("Use this research"). */
  fromResearch?: { runId: string; topic: string };
  identity?: { ready: boolean; count: number };
  /** Saved session this run landed in (signed-in creators). */
  sessionId?: string;
  runId?: string;
  /** The Best toggle after a Best run (the balance moved); never saved with the run. */
  best?: BestOffer | null;
} | null;

export type ToolRunOutput = Omit<NonNullable<ToolRunState>, "error" | "sessionId" | "runId" | "best">;

async function modeLabel(): Promise<"templates" | "llm"> {
  return llmConfigured() && (await llmCallsAllowed()) ? "llm" : "templates";
}

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  return session.user.id;
}

async function loadOwnedChannel(userId: string) {
  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);
  return channel ?? null;
}


function readTopic(formData: FormData) {
  return String(formData.get("topic") ?? "").trim();
}

export async function runTool(...args: Parameters<typeof runToolImpl>): ReturnType<typeof runToolImpl> {
  return meteredAction(() => runToolImpl(...args), (error) => ({ ok: false, error }));
}

async function runToolImpl(prev: ToolRunState, formData: FormData): Promise<ToolRunState> {
  let result: ToolRunState;
  try {
    result = await computeToolRun(prev, formData);
  } catch (error) {
    if (error instanceof UsageLimitError) return { ok: false, error: error.message };
    throw error;
  }
  if (!result?.ok || !result.slug) return result;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return withToolThumbUrl(result);
  const { best, ...output } = result;
  try {
    const channel = await loadOwnedChannel(userId);
    const saved = await saveToolRun({
      userId,
      channelId: channel?.id ?? null,
      tool: result.slug,
      sessionId: String(formData.get("sessionId") ?? "").trim() || null,
      topic: result.topic ?? "",
      inputs: runInputs(formData),
      output,
    });
    revalidatePath("/work");
    return withToolThumbUrl({ ...output, ...saved, best });
  } catch (error) {
    // The result still shows; only the history entry is missing.
    console.error("Failed to save tool run", safeErrorDetail(error));
    return withToolThumbUrl(result);
  }
}

/** The composer settings of a run, so reopening a session can restore them. */
function runInputs(formData: FormData): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const key of ["notes", "sourceUrl", "format", "lengthKey", "channelMemory", "identityOn", "researchRunId", "researchTopic"]) {
    const value = String(formData.get(key) ?? "").trim();
    if (value) inputs[key] = value.slice(0, key === "notes" ? 8000 : 2000);
  }
  return inputs;
}

async function computeToolRun(_prev: ToolRunState, formData: FormData): Promise<ToolRunState> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, error: "Sign in to run tools." };
  const blocked = await produceBlockedMessage(userId);
  if (blocked) return { ok: false, error: blocked };
  const slugValue = String(formData.get("slug") ?? "");
  if (!isToolSlug(slugValue)) return { ok: false, error: "Unknown tool." };
  const topic = readTopic(formData);
  if (topic.length < 3) return { ok: false, error: "Topic needs at least 3 characters." };
  if (topic.length > DESK_TOPIC_MAX) {
    return { ok: false, error: `Topic must be ${DESK_TOPIC_MAX} characters or fewer.` };
  }
  if (!process.env.DATABASE_URL) return { ok: false, error: "Database is not configured." };

  // Best: refused up front when it can't run, so nothing is spent on a run the creator didn't ask for.
  const bestKind = String(formData.get("best") ?? "") === "1" ? TOOLS[slugValue].best : null;
  if (bestKind) {
    const offer = await toolBestOffer(userId, slugValue);
    if (offer?.state !== "ready") {
      return { ok: false, error: bestRefusalMessage(offer?.state === "no_credits" ? "insufficient" : "unavailable"), best: offer };
    }
  }

  const channelMemoryOn = parseMemoryOn(formData.get("channelMemory") ?? "on");
  const identityOn = String(formData.get("identityOn") ?? "on") !== "off";
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 8000) || undefined;
  const sourceUrl = String(formData.get("sourceUrl") ?? "").trim().slice(0, 2000) || undefined;
  const lengthKey = parseLengthKey(formData.get("lengthKey"));
  const preset = lengthPreset(lengthKey);
  const formatValue = String(formData.get("format") ?? "");
  const format =
    formatValue === "long" || formatValue === "short" ? formatValue : preset.format;

  const channel = await loadOwnedChannel(userId);
  // No connected channel still loads context: the public profile of My channels is the fallback.
  const loaded = await loadEngineContext(channel?.id ?? null, userId, { channelMemoryOn, topic });
  const { brain, lessons } = loaded;
  // Context chip: at most 5 channels and 12 videos, whatever was picked.
  const pack = await loadContextPack(getDb(), userId, parseContextSelection(formData), topic);
  const ownFallback = loaded.publicProfile ? `context-channel:${loaded.publicProfile.youtubeId}` : null;
  const intelligence = {
    ...loaded.intelligence,
    claims: [...loaded.intelligence.claims, ...pack.claims.filter((claim) => claim.id !== ownFallback)],
  };
  const identity = identityOn ? loaded.identity : { refs: [] };
  const tier = resolveAutoTier();
  // "Use this research": a saved Research run of this creator; every engine writes from it.
  const attached = slugValue === "research" ? null : await loadAttachedResearch(userId, formData);
  const researchPack = attached
    ? researchPackFromTopicResearch(attached.report, { format, length: preset.label })
    : null;
  const ctx = {
    topic,
    notes,
    sourceUrl,
    kind: "partial_tool" as const,
    brain,
    identity,
    tier,
    lessons: channelMemoryOn ? lessons : [],
    channelMemoryOn,
    intelligence,
    // The creator's writing voice follows the Identity switch, like the rest of Identity.
    voice: identityOn ? loaded.voice : null,
    format,
    targetLengthKey: lengthKey,
    targetWordCount: preset.words,
    durationHint: lengthKey === "auto" ? undefined : preset.label,
    research: researchPack ? researchDigest(researchPack) : undefined,
  };
  const mode = await modeLabel();
  const identityStatus = identityEngine(identity);
  const identityOut = { ready: identityStatus.ready, count: identity.refs.length };

  const run = async (): Promise<NonNullable<ToolRunState>> => {
    if (slugValue === "research") {
      const research = await topicResearchEngine({
        topic,
        notes,
        sourceUrl,
        channelNote: researchChannelNote({ identity, intelligence }),
        libraryHits: pack.hits,
        ownChannelTitles: pack.channels.filter((row) => row.own && row.title).map((row) => row.title!),
        tier,
      });
      return { ok: true, slug: slugValue, topic, tier, mode, research };
    }
    return runToolEngines({ slug: slugValue, userId, topic, tier, mode, ctx, identityOut, bestImage: bestKind === "image", attached, researchPack });
  };
  if (!bestKind || bestKind === "image") {
    const result = await run();
    return bestKind ? { ...result, best: await toolBestOffer(userId, slugValue) } : result;
  }
  // Best on the writing: held first, charged only when a Best model answered.
  const tool = TOOLS[slugValue];
  const best = await runBest({ userId, size: bestKind, reason: `best:tool:${slugValue}`, tasks: tool.bestTasks }, run);
  if (!best.ok) return { ok: false, error: bestRefusalMessage(best.refused), best: await toolBestOffer(userId, slugValue) };
  return { ...best.value, best: await toolBestOffer(userId, slugValue) };
}

async function runToolEngines({
  slug: slugValue,
  userId,
  topic,
  tier,
  mode,
  ctx,
  identityOut,
  bestImage,
  attached,
  researchPack,
}: {
  slug: ToolSlug;
  userId: string;
  topic: string;
  tier: ReturnType<typeof resolveAutoTier>;
  mode: "templates" | "llm";
  ctx: EngineContext;
  identityOut: { ready: boolean; count: number };
  bestImage: boolean;
  attached: { runId: string; report: TopicResearch } | null;
  researchPack: ReturnType<typeof researchPackFromTopicResearch> | null;
}): Promise<NonNullable<ToolRunState>> {
  const tool = TOOLS[slugValue];
  const fromResearch = attached ? { fromResearch: { runId: attached.runId, topic: attached.report.topic } } : {};
  if (slugValue === "packaging") {
    // Thumbnails: one image, nothing else. The concept and its working title stay internal.
    const packages = await packageEngine(ctx);
    const specs = await thumbnailEngine({ ...ctx, packages });
    const pick = packages.find((item) => item.recommended) ?? packages[0];
    const spec = specs.find((item) => item.slot === pick?.slot) ?? specs[0];
    const thumbnail = await renderToolThumbnail(userId, spec, bestImage ? "best" : "standard");
    return { ok: true, slug: slugValue, topic, tier, mode, thumbnails: spec ? [spec] : [], thumbnail, identity: identityOut, ...fromResearch };
  }

  if (tool.engine === "package") {
    const packages = await packageEngine(ctx);
    return {
      ok: true,
      slug: slugValue,
      topic,
      tier,
      mode,
      packages,
      identity: identityOut,
      ...fromResearch,
    };
  }

  if (tool.engine === "script") {
    const sections = await scriptEngine(ctx);
    return { ok: true, slug: slugValue, topic, tier, mode, sections, ...fromResearch };
  }

  if (tool.engine === "kit") {
    const packages = await packageEngine(ctx);
    const sections = await scriptEngine(ctx);
    const title = packages.find((item) => item.recommended)?.title ?? packages[0]?.title ?? topic;
    const kit = await kitEngine({
      title,
      topic,
      tier,
      sections: sections.map((section) => ({
        startLabel: section.startLabel,
        title: section.title,
        fullScript: section.fullScript,
        talkingPoints: section.talkingPoints,
      })),
      // With research attached the description credits its sources.
      includePublishSources: Boolean(attached),
      research: ctx.research,
      promise: researchPack?.brief.promise,
      sourceUrls: attached ? researchSourceUrls(attached.report) : undefined,
      creator: creatorBrief(ctx),
    });
    return { ok: true, slug: slugValue, topic, tier, mode, packages, kit, ...fromResearch };
  }

  const moments = await clipEngine(ctx);
  return { ok: true, slug: slugValue, topic, tier, mode, moments, ...fromResearch };
}

/** The creator's own saved Research run named by the form, or null. */
async function loadAttachedResearch(userId: string, formData: FormData): Promise<{ runId: string; report: TopicResearch } | null> {
  const runId = String(formData.get("researchRunId") ?? "").trim().slice(0, 64);
  if (!runId) return null;
  const run = await loadToolRun<ToolRunOutput>({ userId, runId, tool: "research" });
  return run?.output.research ? { runId: run.id, report: run.output.research } : null;
}

export async function produceFromResearch(...args: Parameters<typeof produceFromResearchImpl>): ReturnType<typeof produceFromResearchImpl> {
  return meteredAction(() => produceFromResearchImpl(...args), () => redirect("/?desk=limit"));
}

/**
 * Research → the full Video: a progressive Produce whose Research stage is this
 * research, so Thumbnail, Script, Edit and Kit are all written from it. `angle` picks one of the
 * research's angles ("Make this").
 */
async function produceFromResearchImpl(formData: FormData) {
  const userId = await requireUserId();
  if (await produceBlockedMessage(userId)) redirect("/?desk=limit");
  if (!process.env.DATABASE_URL) redirect("/tools/research");
  const runId = String(formData.get("researchRunId") ?? "").trim().slice(0, 64);
  const run = runId ? await loadToolRun<ToolRunOutput>({ userId, runId, tool: "research" }) : null;
  const report = run?.output.research;
  if (!run || !report) redirect("/tools/research");
  const angleValue = String(formData.get("angle") ?? "");
  const angleIndex = /^\d+$/.test(angleValue) && Number(angleValue) < report.angles.length ? Number(angleValue) : null;
  const topic = (angleIndex != null ? report.angles[angleIndex]!.title : report.topic).trim().slice(0, DESK_TOPIC_MAX);
  const preset = lengthPreset("auto");
  const seedResearch = researchPackFromTopicResearch(report, {
    format: preset.format,
    length: preset.label,
    angleIndex,
    origin: { tool: "research", sessionId: run.sessionId, runId: run.id },
  });
  const channel = await loadOwnedChannel(userId);

  let videoId: string | undefined;
  try {
    const result = await createCompleteCut({
      channelId: channel?.id ?? null,
      userId,
      topic,
      kind: "next",
      mode: "progressive",
      tier: resolveAutoTier(),
      seedResearch,
    });
    videoId = result.videoId;
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    console.error("Failed to produce from research", safeErrorDetail(error));
    const recovery = recoverAfterProduceFailure({ videoId, error });
    if (recovery.keepProject) redirect(`/videos/${recovery.videoId}`);
    redirect(`/tools/research?session=${run.sessionId}`);
  }
  revalidatePath("/work");
  redirect(`/videos/${videoId}`);
}

export async function startVideoFromTool(...args: Parameters<typeof startVideoFromToolImpl>): ReturnType<typeof startVideoFromToolImpl> {
  return meteredAction(() => startVideoFromToolImpl(...args), () => redirect("/?desk=limit"));
}

async function startVideoFromToolImpl(formData: FormData) {
  const userId = await requireUserId();
  if (await produceBlockedMessage(userId)) redirect("/?desk=limit");
  const slugValue = String(formData.get("slug") ?? "");
  if (!isToolSlug(slugValue)) return;
  const topic = readTopic(formData);
  if (topic.length < 3) return;
  if (topic.length > DESK_TOPIC_MAX) return;
  if (!process.env.DATABASE_URL) return;

  const channel = await loadOwnedChannel(userId);
  // Research → "Make this video": the research rides along as the Video's notes.
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 8000) || null;

  try {
    const { videoId } = await createCompleteCut({
      channelId: channel?.id ?? null,
      userId,
      topic,
      notes,
      kind: "partial_tool",
      sourceTool: TOOLS[slugValue].sourceTool,
      tier: resolveAutoTier(),
    });
    redirect(`/videos/${videoId}`);
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    console.error("Failed to start video from tool", safeErrorDetail(error));
    redirect("/tools");
  }
}

async function sessionUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id && process.env.DATABASE_URL ? session.user.id : null;
}

export async function listToolChats(slug: string, query = ""): Promise<ToolSessionSummary[]> {
  const userId = await sessionUserId();
  if (!userId || !isToolSlug(slug)) return [];
  return listToolSessions({ userId, tool: slug, query: String(query).slice(0, 100), limit: 100 });
}

export async function openToolChat(sessionId: string): Promise<ToolRunRecord<ToolRunOutput>[]> {
  const userId = await sessionUserId();
  if (!userId || !sessionId) return [];
  const session = await loadToolSession<ToolRunOutput>({ userId, sessionId: String(sessionId) });
  return Promise.all((session?.runs ?? []).map(async (run) => ({ ...run, output: await withToolThumbUrl(run.output) })));
}

export async function renameToolChat(sessionId: string, title: string): Promise<boolean> {
  const userId = await sessionUserId();
  if (!userId) return false;
  const ok = await renameToolSession({ userId, sessionId: String(sessionId), title: String(title) });
  if (ok) revalidatePath("/work");
  return ok;
}

export async function deleteToolChat(sessionId: string): Promise<boolean> {
  const userId = await sessionUserId();
  if (!userId) return false;
  const ok = await deleteToolSession({ userId, sessionId: String(sessionId) });
  if (ok) revalidatePath("/work");
  return ok;
}
