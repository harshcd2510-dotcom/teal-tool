import { YOUTUBE_PUBLIC_CACHE_MAX_TTL_MS, type PublicYoutubeMetadata } from "./types.ts";

export function clampCacheExpiry(fetchedAt: Date, requestedExpiresAt: Date): Date {
  const max = new Date(fetchedAt.getTime() + YOUTUBE_PUBLIC_CACHE_MAX_TTL_MS);
  return requestedExpiresAt.getTime() > max.getTime() ? max : requestedExpiresAt;
}

export function defaultCacheExpiry(fetchedAt: Date): Date {
  return new Date(fetchedAt.getTime() + YOUTUBE_PUBLIC_CACHE_MAX_TTL_MS);
}

export function isPublicCacheFresh(
  row: { expiresAt: Date },
  now: Date = new Date(),
): boolean {
  return row.expiresAt.getTime() > now.getTime();
}

export function asPublicMetadata(
  row: Omit<PublicYoutubeMetadata, "fresh">,
  now: Date = new Date(),
): PublicYoutubeMetadata {
  return { ...row, fresh: isPublicCacheFresh(row, now) };
}

/** Expired cache is a miss — never live YouTube, never Channel Brain. */
export function servePublicCache(
  row: Omit<PublicYoutubeMetadata, "fresh"> | null | undefined,
  now: Date = new Date(),
): PublicYoutubeMetadata | null {
  if (!row) return null;
  const view = asPublicMetadata(row, now);
  return view.fresh ? view : null;
}
