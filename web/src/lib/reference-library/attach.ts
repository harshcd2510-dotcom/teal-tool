import { eq } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { normalizeLibrarySelection, type ProducePayloadSlice } from "../videos/produce-duplicate.ts";
import { attachReferenceToVideo, getItem, listLibrary, listVideoReferenceAttachments, type LibraryDb } from "./store.ts";
import { expandAttachSelection } from "./retrieve.ts";
import { LIBRARY_ASPECTS, LIBRARY_ATTACH_CAP, MY_CHANNELS_ROLE, type LibraryAspect, type VideoReferenceAttachment } from "./types.ts";

export function parseLibraryAttachForm(formData: FormData): {
  itemIds: string[];
  collectionIds: string[];
  aspects: Record<string, LibraryAspect[]>;
} {
  // The context chip posts context*; the + menu's Library picks post library*. Both attach.
  const read = (...names: string[]) => [
    ...new Set(names.flatMap((name) => formData.getAll(name).map((value) => String(value).trim())).filter(Boolean)),
  ];
  const itemIds = read("libraryItemId", "contextItemId");
  const collectionIds = read("libraryCollectionId", "contextCollectionId");
  const aspects: Record<string, LibraryAspect[]> = {};
  for (const raw of formData.getAll("libraryAspect").map((value) => String(value))) {
    const [itemId, aspect] = raw.split(":");
    if (!itemId || !(LIBRARY_ASPECTS as readonly string[]).includes(aspect ?? "")) continue;
    const list = (aspects[itemId] ??= []);
    if (!list.includes(aspect as LibraryAspect)) list.push(aspect as LibraryAspect);
  }
  return { itemIds, collectionIds, aspects };
}

export async function attachLibrarySelectionToVideo(
  db: LibraryDb,
  userId: string,
  videoId: string,
  selection: { itemIds: string[]; collectionIds: string[]; aspects?: Record<string, LibraryAspect[]> },
): Promise<VideoReferenceAttachment[]> {
  if (selection.itemIds.length === 0 && selection.collectionIds.length === 0) return [];
  // The ownership check precedes persisting any collection pointers.
  await listVideoReferenceAttachments(db, userId, videoId);
  await db.update(schema.videos).set({ librarySelectionJson: normalizeLibrarySelection(selection) })
    .where(eq(schema.videos.id, videoId));
  const snapshot = await listLibrary(db, userId);
  const itemIds = expandAttachSelection({
    itemIds: selection.itemIds,
    collectionIds: [],
    items: snapshot.items,
    cap: LIBRARY_ATTACH_CAP,
  });
  const attachments: VideoReferenceAttachment[] = [];
  for (const itemId of itemIds) {
    const item = await getItem(db, userId, itemId);
    if (!item) continue;
    attachments.push(
      await attachReferenceToVideo(db, userId, {
        videoId,
        itemId,
        role: item.kind === "channel" ? "research" : "inspiration",
      }),
    );
  }
  return attachments;
}

/** Resolve collection pointers before ranking; collection size is never an attach cap. */
export async function listVideoLibraryEvidenceItems(db: LibraryDb, userId: string, videoId: string) {
  const attached = await listVideoReferenceAttachments(db, userId, videoId);
  const [video] = await db.select({ selection: schema.videos.librarySelectionJson })
    .from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  const selection = normalizeLibrarySelection(video?.selection as ProducePayloadSlice["libraryAttach"]);
  if (attached.items.length === 0 && selection.collectionIds.length === 0) {
    return { items: [], publicByYoutubeId: {}, aspects: selection.aspects, myChannelsCollectionId: null };
  }
  const snapshot = await listLibrary(db, userId);
  const collections = new Set(selection.collectionIds);
  const attachedIds = new Set(attached.items.map((item) => item.id));
  const items = snapshot.items.filter((item) => item.kind !== "thumbnail" && (
    attachedIds.has(item.id) || item.collectionIds.some((id) => collections.has(id))
  ));
  const myChannelsCollectionId = snapshot.collections.find((row) => row.role === MY_CHANNELS_ROLE)?.id ?? null;
  return { items, publicByYoutubeId: snapshot.publicByYoutubeId, aspects: selection.aspects, myChannelsCollectionId };
}

const PREFILL_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** "Thumbnails / Titles / Format like this" from Library → Home composer (`/?ref=&collection=&like=`). */
export function parseLibraryPrefill(
  params: { ref?: string; collection?: string; like?: string },
  ownedCollectionIds: string[],
): { youtubeId: string; collectionId: string; aspect: LibraryAspect } | null {
  if (!params.ref || !PREFILL_VIDEO_ID.test(params.ref)) return null;
  if (!params.collection || !ownedCollectionIds.includes(params.collection)) return null;
  const aspect = (LIBRARY_ASPECTS as readonly string[]).includes(params.like ?? "")
    ? (params.like as LibraryAspect)
    : "thumbnail";
  return { youtubeId: params.ref, collectionId: params.collection, aspect };
}
