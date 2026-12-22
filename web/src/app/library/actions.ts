"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getDb } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { safeErrorDetail } from "@/lib/log/safe-error";
import {
  askLibraryCollection,
  createCollection,
  deleteCollection,
  getFreshPublicCache,
  ingestTrackedChannel,
  promoteLibraryThumbnailToIdentity,
  removeFromCollection,
  renameCollection,
  saveReference,
} from "@/lib/reference-library";
import { ReferenceLibraryError } from "@/lib/reference-library/errors";
import { anglesCompleter, pitchAngles, type Angle } from "@/lib/reference-library/angles";
import { angleSourceFor } from "@/lib/reference-library/collection-view";
import { channelMemoryNote, loadCollectionView, ownedChannelForUser } from "@/lib/reference-library/load-collection";
import { canonicalChannelUrl, canonicalWatchUrl } from "@/lib/reference-library/parse-youtube";
import { searchChannelsForTrack, type ChannelSearchOutcome } from "@/lib/reference-library/search";
import { ensureMyChannels, MY_CHANNELS_ROLE } from "@/lib/reference-library/my-channels";
import { proposeSuggestionsWithLlm, refreshCollectionSuggestions } from "@/lib/reference-library/suggest";
import type { ChannelSearchResult } from "@/lib/reference-library/types";
import { identityNote } from "@/lib/identity/note";
import { getIdentitySettings } from "@/lib/identity/store";
import { createCompleteCut, resolveAutoTier } from "@/lib/videos/create-cut";
import {
  fetchChannelsByHandles,
  fetchChannelsByIds,
  fetchPublicYoutubeMetadata,
  officialPublicDataClient,
  youtubeDataApiKey,
} from "@/lib/youtube/public-data";
import { searchChannelsByName } from "@/lib/youtube/public-search";
import { meteredAction } from "@/lib/metering/session";
import { bestOffer, capProduceBestSize, holdProduceBest } from "@/lib/llm/best";
import { produceBestSize } from "@/lib/videos/engine-context";
import type { BestOffer } from "@/lib/llm/route-table";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";

export type LibraryActionState = { error?: string; ok?: boolean };

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." } as const;
  if (!process.env.DATABASE_URL) return { error: "Database is not configured." } as const;
  return { userId: session.user.id } as const;
}

function fail(error: unknown): LibraryActionState {
  if (error instanceof ReferenceLibraryError) return { error: error.message };
  console.error(safeErrorDetail(error));
  return { error: "Could not update Library." };
}

function refresh() {
  revalidatePath("/library");
  revalidatePath("/library/[collectionId]", "page");
  revalidatePath("/api/library");
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const ANGLES_ERROR = "Couldn't pitch angles — try again";

async function enqueueChannelIngest(userId: string, itemId: string) {
  try {
    await inngest.send({
      name: "library/channel.ingest",
      data: { userId, itemId },
    });
  } catch (error) {
    console.error("Failed to enqueue Library ingest", safeErrorDetail(error));
  }
}

/** Fetch a channel's uploads now so its breakouts show on the next render; queue it if that fails. */
async function ingestNow(userId: string, itemId: string) {
  try {
    await ingestTrackedChannel(getDb(), userId, itemId, officialPublicDataClient());
  } catch (error) {
    console.error("Library ingest failed; queued for retry", safeErrorDetail(error));
    await enqueueChannelIngest(userId, itemId);
  }
}

export async function createCollectionAction(
  _prev: LibraryActionState | null,
  formData: FormData,
): Promise<LibraryActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  let createdId: string;
  try {
    const created = await createCollection(getDb(), authz.userId, String(formData.get("name") ?? ""));
    createdId = created.id;
    refresh();
  } catch (error) {
    return fail(error);
  }
  redirect(`/library/${createdId}`);
}

export async function renameCollectionAction(
  _prev: LibraryActionState | null,
  formData: FormData,
): Promise<LibraryActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  try {
    await renameCollection(
      getDb(),
      authz.userId,
      String(formData.get("collectionId") ?? ""),
      String(formData.get("name") ?? ""),
    );
    refresh();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteCollectionAction(formData: FormData): Promise<void> {
  const authz = await requireUserId();
  if ("error" in authz) return;
  try {
    await deleteCollection(getDb(), authz.userId, String(formData.get("collectionId") ?? ""));
    refresh();
  } catch (error) {
    fail(error);
    return;
  }
  redirect("/library");
}

export async function removeFromCollectionAction(formData: FormData): Promise<void> {
  const authz = await requireUserId();
  if ("error" in authz) return;
  try {
    await removeFromCollection(
      getDb(),
      authz.userId,
      String(formData.get("itemId") ?? ""),
      String(formData.get("collectionId") ?? ""),
    );
    refresh();
  } catch (error) {
    fail(error);
  }
}

export type LibraryAskState = {
  error?: string;
  answer?: string;
  retrieved?: Array<{ title: string; url: string | null; source: string }>;
};

export async function askLibraryAction(...args: Parameters<typeof askLibraryActionImpl>): ReturnType<typeof askLibraryActionImpl> {
  return meteredAction(() => askLibraryActionImpl(...args), (error) => ({ error }));
}

async function askLibraryActionImpl(
  _prev: LibraryAskState | null,
  formData: FormData,
): Promise<LibraryAskState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const collectionId = String(formData.get("collectionId") ?? "");
  const query = String(formData.get("query") ?? "");
  if (!collectionId) return { error: "Choose a collection first." };
  try {
    const result = await askLibraryCollection(getDb(), authz.userId, { collectionId, query });
    return {
      answer: result.answer,
      retrieved: result.retrieved.map((hit) => ({
        title: hit.title,
        url: hit.url,
        source: hit.source,
      })),
    };
  } catch (error) {
    if (error instanceof ReferenceLibraryError) return { error: error.message };
    console.error(safeErrorDetail(error));
    return { error: "Could not ask Teal about this collection." };
  }
}

export async function refreshTrackedChannelAction(formData: FormData): Promise<void> {
  const authz = await requireUserId();
  if ("error" in authz) return;
  const itemId = String(formData.get("itemId") ?? "");
  if (!itemId) return;
  await ingestNow(authz.userId, itemId);
  refresh();
}

export type PromoteStyleState = { error?: string; ok?: boolean };

export async function promoteThumbnailStyleAction(
  _prev: PromoteStyleState | null,
  formData: FormData,
): Promise<PromoteStyleState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  try {
    const result = await promoteLibraryThumbnailToIdentity(getDb(), {
      userId: authz.userId,
      itemId: String(formData.get("itemId") ?? "") || null,
      youtubeId: String(formData.get("youtubeId") ?? "") || null,
      collectionId: String(formData.get("collectionId") ?? "") || null,
      kind: String(formData.get("kind") ?? "") || null,
      auto: formData.get("auto") === "true",
    });
    if (!result.ok) return { error: result.error };
    revalidatePath("/identity");
    refresh();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

function liveSearchDeps() {
  if (!youtubeDataApiKey()) return null;
  return {
    byName: (query: string) => searchChannelsByName(query),
    byIds: (ids: string[]) => fetchChannelsByIds(ids),
    byHandle: (handle: string) => fetchPublicYoutubeMetadata({ kind: "channel", youtubeId: null, handle }),
    byVideoId: async (videoId: string) =>
      (await fetchPublicYoutubeMetadata({ kind: "video", youtubeId: videoId }))?.channelYoutubeId ?? null,
  };
}

export async function searchChannelsAction(query: string): Promise<ChannelSearchOutcome | { status: "signed_out" }> {
  const authz = await requireUserId();
  if ("error" in authz) return { status: "signed_out" };
  try {
    return await searchChannelsForTrack(getDb(), authz.userId, String(query ?? "").slice(0, 120), liveSearchDeps());
  } catch (error) {
    console.error("Library channel search failed", safeErrorDetail(error));
    return { status: "ok", results: [] };
  }
}

export async function trackChannelByIdAction(
  input: { collectionId: string; youtubeId: string },
): Promise<LibraryActionState & { itemId?: string }> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!CHANNEL_ID.test(input.youtubeId) || !input.collectionId) return { error: "Pick a channel first." };
  try {
    // The context chip can add to My channels before the collection exists.
    const collectionId =
      input.collectionId === MY_CHANNELS_ROLE ? (await ensureMyChannels(getDb(), authz.userId)).id : input.collectionId;
    const item = await saveReference(getDb(), authz.userId, {
      kind: "channel",
      url: canonicalChannelUrl(input.youtubeId),
      collectionId,
    });
    await ingestNow(authz.userId, item.id);
    refresh();
    revalidatePath("/");
    return { ok: true, itemId: item.id };
  } catch (error) {
    return fail(error);
  }
}

export async function refreshSuggestionsAction(...args: Parameters<typeof refreshSuggestionsActionImpl>): ReturnType<typeof refreshSuggestionsActionImpl> {
  return meteredAction(() => refreshSuggestionsActionImpl(...args), () => ({ status: "no_plan", channels: [] }));
}

async function refreshSuggestionsActionImpl(
  collectionId: string,
): Promise<{ status: string; channels: ChannelSearchResult[] }> {
  const authz = await requireUserId();
  if ("error" in authz) return { status: "signed_out", channels: [] };
  const deps = youtubeDataApiKey()
    ? {
        propose: proposeSuggestionsWithLlm,
        byHandles: (handles: string[]) => fetchChannelsByHandles(handles),
        byName: (query: string) => searchChannelsByName(query),
        byIds: (ids: string[]) => fetchChannelsByIds(ids),
      }
    : null;
  try {
    const owned = await ownedChannelForUser(authz.userId);
    const out = await refreshCollectionSuggestions(getDb(), authz.userId, collectionId, {
      identity: (await identityNote(authz.userId)) ?? null,
      ownedChannelYoutubeIds: owned?.youtubeChannelId ? [owned.youtubeChannelId] : [],
    }, deps);
    return out;
  } catch (error) {
    console.error("Library suggestions failed", safeErrorDetail(error));
    return { status: "error", channels: [] };
  }
}

export async function pitchAnglesAction(...args: Parameters<typeof pitchAnglesActionImpl>): ReturnType<typeof pitchAnglesActionImpl> {
  return meteredAction(() => pitchAnglesActionImpl(...args), (error) => ({ error }));
}

async function pitchAnglesActionImpl(input: {
  collectionId: string;
  youtubeId: string;
}): Promise<{ angles?: Angle[]; error?: string; best?: BestOffer | null }> {
  const authz = await requireUserId();
  if ("error" in authz) return { error: authz.error };
  if (!VIDEO_ID.test(input.youtubeId)) return { error: ANGLES_ERROR };
  try {
    const db = getDb();
    const [loaded, meta] = await Promise.all([
      loadCollectionView(db, authz.userId, input.collectionId),
      getFreshPublicCache(db, input.youtubeId),
    ]);
    const source = loaded ? angleSourceFor(loaded.view, input.youtubeId, meta?.description ?? null) : null;
    if (!source) return { error: ANGLES_ERROR };
    const [identity, channelMemory] = await Promise.all([
      identityNote(authz.userId),
      channelMemoryNote(authz.userId),
    ]);
    const angles = await pitchAngles(source, { identity: identity ?? null, channelMemory }, anglesCompleter());
    if (!angles) return { error: ANGLES_ERROR };
    // Best · 15 for the Produce an angle starts, like the Home composer.
    const best = await produceBestSize(authz.userId)
      .then((size) => bestOffer(authz.userId, size))
      .catch(() => null);
    return { angles, best };
  } catch (error) {
    console.error("Library angles failed", safeErrorDetail(error));
    return { error: ANGLES_ERROR };
  }
}

export async function pinDiscoveredAction(input: { collectionId: string; youtubeId: string }): Promise<LibraryActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!VIDEO_ID.test(input.youtubeId)) return { error: "Could not pin." };
  try {
    await saveReference(getDb(), authz.userId, {
      kind: "video",
      url: canonicalWatchUrl(input.youtubeId),
      collectionId: input.collectionId,
      selected: true,
    });
    refresh();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

/** Picked angle → pin the breakout, start a progressive Produce with it attached, open the Video. */
export async function makeMyVersionAction(...args: Parameters<typeof makeMyVersionActionImpl>): ReturnType<typeof makeMyVersionActionImpl> {
  return meteredAction(() => makeMyVersionActionImpl(...args), () => redirect("/?desk=limit"));
}

async function makeMyVersionActionImpl(formData: FormData): Promise<void> {
  const authz = await requireUserId();
  if ("error" in authz) redirect("/library");
  if (await produceBlockedMessage(authz.userId)) redirect("/?desk=limit");
  const collectionId = String(formData.get("collectionId") ?? "");
  const youtubeId = String(formData.get("youtubeId") ?? "");
  const title = String(formData.get("title") ?? "").trim().slice(0, 100);
  const hook = String(formData.get("hook") ?? "").trim().slice(0, 160);
  if (!VIDEO_ID.test(youtubeId) || !title) redirect(`/library/${encodeURIComponent(collectionId)}`);
  // Best · 15: held against the new Video before its stages start, settled like a Home Produce. If the
  // balance can't cover it any more, the Produce runs on Auto and nothing is charged.
  const wantsBest = String(formData.get("best") ?? "") === "1";
  const userId = authz.userId;
  let videoId: string;
  try {
    const db = getDb();
    const watchUrl = canonicalWatchUrl(youtubeId);
    const pin = await saveReference(db, authz.userId, { kind: "video", url: watchUrl, collectionId, selected: true });
    const [channel, settings] = await Promise.all([ownedChannelForUser(authz.userId), getIdentitySettings(authz.userId)]);
    const result = await createCompleteCut({
      channelId: channel?.id ?? null,
      userId: authz.userId,
      topic: title,
      notes: hook,
      sourceUrl: watchUrl,
      tier: resolveAutoTier(),
      channelMemoryOn: true,
      identityOn: settings.globalOn,
      lengthKey: "auto",
      kind: "next",
      contextAttachments: [],
      voiceIngests: [],
      libraryAttach: { itemIds: [pin.id], collectionIds: [], aspects: {} },
      mode: "progressive",
      beforeSchedule: wantsBest
        ? async (newVideoId) => {
            const size = capProduceBestSize(await produceBestSize(userId, newVideoId), formData.get("bestPrice"));
            await holdProduceBest(userId, newVideoId, size);
          }
        : undefined,
    });
    videoId = result.videoId;
  } catch (error) {
    console.error("Make my version failed", safeErrorDetail(error));
    redirect(`/library/${encodeURIComponent(collectionId)}?made=error`);
  }
  redirect(`/videos/${videoId}`);
}
