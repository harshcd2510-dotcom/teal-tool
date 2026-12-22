import { eq, and } from "drizzle-orm";
import {
  getIdentityField,
  promoteExplicitIdentityField,
  type IdentityWriteResult,
} from "../identity/store.ts";
import {
  encodedStyleReferences,
  mergeStyleReferences,
  parseStyleReferences,
  removeStyleReference,
  STYLE_REFERENCES_KEY,
  youtubeThumbUrl,
  type ThumbnailStyleReference,
} from "../identity/style-references.ts";
import { autoPromoteLibraryToIdentity } from "./boundary.ts";
import { OwnedReferenceBoundaryError, ReferenceLibraryError } from "./errors.ts";
import { canonicalWatchUrl, parseYoutubeVideoId } from "./parse-youtube.ts";
import { getFreshPublicCache, getItem, type LibraryDb } from "./store.ts";
import * as schema from "../db/schema.ts";

export { autoPromoteLibraryToIdentity };

export function refuseLibraryChannelPromoteToIdentity(): never {
  throw new OwnedReferenceBoundaryError(
    "A whole channel cannot become Identity. Use as Thumbnail Style Reference on a specific thumbnail.",
  );
}

export function refuseLibraryCollectionPromoteToIdentity(): never {
  throw new OwnedReferenceBoundaryError(
    "A collection cannot become Identity. Use as Thumbnail Style Reference on a specific thumbnail.",
  );
}

export type PromoteLibraryThumbnailInput = {
  userId: string;
  itemId?: string | null;
  youtubeId?: string | null;
  collectionId?: string | null;
  auto?: boolean;
  kind?: string | null;
};

async function userTracksChannel(db: LibraryDb, userId: string, channelYoutubeId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.referenceItems.id })
    .from(schema.referenceItems)
    .where(
      and(
        eq(schema.referenceItems.userId, userId),
        eq(schema.referenceItems.kind, "channel"),
        eq(schema.referenceItems.youtubeId, channelYoutubeId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function userPinForVideo(db: LibraryDb, userId: string, youtubeId: string) {
  const [row] = await db
    .select()
    .from(schema.referenceItems)
    .where(
      and(
        eq(schema.referenceItems.userId, userId),
        eq(schema.referenceItems.kind, "video"),
        eq(schema.referenceItems.youtubeId, youtubeId),
      ),
    )
    .limit(1);
  return row ?? null;
}

function asVideoId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return parseYoutubeVideoId(raw);
}

async function resolvePromoteTarget(
  db: LibraryDb,
  input: PromoteLibraryThumbnailInput,
): Promise<ThumbnailStyleReference> {
  if (input.auto) autoPromoteLibraryToIdentity(input);
  if (input.collectionId && !input.itemId && !input.youtubeId) {
    refuseLibraryCollectionPromoteToIdentity();
  }
  if (input.kind === "channel" || input.kind === "collection") {
    if (input.kind === "collection") refuseLibraryCollectionPromoteToIdentity();
    refuseLibraryChannelPromoteToIdentity();
  }

  const itemId = input.itemId?.trim() || null;
  if (itemId) {
    const item = await getItem(db, input.userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    if (item.kind === "channel") refuseLibraryChannelPromoteToIdentity();
    if (item.kind !== "video" && item.kind !== "thumbnail") {
      throw new ReferenceLibraryError("Use as Thumbnail Style Reference on a specific thumbnail.", "invalid");
    }
    const youtubeId = asVideoId(item.youtubeId) ?? asVideoId(item.url);
    if (!youtubeId) {
      throw new ReferenceLibraryError("This item has no video thumbnail to promote.", "invalid");
    }
    const cached = await getFreshPublicCache(db, youtubeId);
    const title = item.title || cached?.title || youtubeId;
    const thumbUrl = cached?.thumbUrl || youtubeThumbUrl(youtubeId);
    return {
      youtubeId,
      title,
      thumbUrl,
      url: item.url || canonicalWatchUrl(youtubeId),
      source: "library_pin",
      itemId: item.id,
    };
  }

  const youtubeId = asVideoId(input.youtubeId);
  if (!youtubeId) {
    throw new ReferenceLibraryError("Use as Thumbnail Style Reference on a specific thumbnail.", "invalid");
  }

  const pin = await userPinForVideo(db, input.userId, youtubeId);
  if (pin) {
    const cached = await getFreshPublicCache(db, youtubeId);
    return {
      youtubeId,
      title: pin.title || cached?.title || youtubeId,
      thumbUrl: cached?.thumbUrl || youtubeThumbUrl(youtubeId),
      url: pin.url || canonicalWatchUrl(youtubeId),
      source: "library_pin",
      itemId: pin.id,
    };
  }

  const cached = await getFreshPublicCache(db, youtubeId);
  if (!cached || cached.kind !== "video") {
    throw new ReferenceLibraryError("That thumbnail is not in your Library.", "not_found");
  }
  if (!cached.channelYoutubeId || !(await userTracksChannel(db, input.userId, cached.channelYoutubeId))) {
    throw new ReferenceLibraryError("That thumbnail is not in your Library.", "not_found");
  }
  return {
    youtubeId,
    title: cached.title || youtubeId,
    thumbUrl: cached.thumbUrl || youtubeThumbUrl(youtubeId),
    url: canonicalWatchUrl(youtubeId),
    source: "library_discovered",
    itemId: null,
  };
}

export async function promoteLibraryThumbnailToIdentity(
  db: LibraryDb,
  input: PromoteLibraryThumbnailInput,
): Promise<{ ok: true; reference: ThumbnailStyleReference } | IdentityWriteResult> {
  const next = await resolvePromoteTarget(db, input);
  const existing = await getIdentityField(input.userId, "creative_thumb", STYLE_REFERENCES_KEY);
  const merged = mergeStyleReferences(parseStyleReferences(existing?.value ?? null), next);
  const written = await promoteExplicitIdentityField({
    userId: input.userId,
    card: "creative_thumb",
    key: STYLE_REFERENCES_KEY,
    value: encodedStyleReferences(merged),
  });
  if (!written.ok) return written;
  return { ok: true, reference: next };
}

export async function removeLibraryThumbnailStyleReference(input: {
  userId: string;
  youtubeId: string;
}): Promise<IdentityWriteResult> {
  const youtubeId = asVideoId(input.youtubeId);
  if (!youtubeId) return { ok: false, error: "Missing thumbnail." };
  const existing = await getIdentityField(input.userId, "creative_thumb", STYLE_REFERENCES_KEY);
  const next = removeStyleReference(parseStyleReferences(existing?.value ?? null), youtubeId);
  return promoteExplicitIdentityField({
    userId: input.userId,
    card: "creative_thumb",
    key: STYLE_REFERENCES_KEY,
    value: encodedStyleReferences(next),
  });
}
