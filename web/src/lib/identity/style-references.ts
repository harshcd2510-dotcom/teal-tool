import type { IdentityFieldValue } from "./types.ts";

export const STYLE_REFERENCES_KEY = "style_references";

export const THUMBNAIL_STYLE_SOURCES = ["library_pin", "library_discovered"] as const;
export type ThumbnailStyleSource = (typeof THUMBNAIL_STYLE_SOURCES)[number];

export type ThumbnailStyleReference = {
  youtubeId: string;
  title: string;
  thumbUrl: string;
  url: string;
  source: ThumbnailStyleSource;
  itemId: string | null;
};

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function isStyleReferencesKey(card: string, key: string): boolean {
  return card === "creative_thumb" && key === STYLE_REFERENCES_KEY;
}

export function youtubeThumbUrl(youtubeId: string): string {
  return `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;
}

export function isThumbnailStyleSource(value: string): value is ThumbnailStyleSource {
  return (THUMBNAIL_STYLE_SOURCES as readonly string[]).includes(value);
}

export function encodeStyleReference(ref: ThumbnailStyleReference): string {
  return JSON.stringify({
    youtubeId: ref.youtubeId,
    title: ref.title,
    thumbUrl: ref.thumbUrl,
    url: ref.url,
    source: ref.source,
    itemId: ref.itemId,
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseOne(raw: unknown): ThumbnailStyleReference | null {
  if (raw == null) return null;
  let value: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("{")) {
      try {
        value = JSON.parse(trimmed);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }
  const record = asRecord(value);
  if (!record) return null;
  const youtubeId = typeof record.youtubeId === "string" ? record.youtubeId.trim() : "";
  if (!VIDEO_ID.test(youtubeId)) return null;
  const title = typeof record.title === "string" ? record.title.trim() : youtubeId;
  const thumbUrl =
    typeof record.thumbUrl === "string" && record.thumbUrl.trim()
      ? record.thumbUrl.trim()
      : youtubeThumbUrl(youtubeId);
  const url =
    typeof record.url === "string" && record.url.trim()
      ? record.url.trim()
      : `https://www.youtube.com/watch?v=${youtubeId}`;
  const source = typeof record.source === "string" && isThumbnailStyleSource(record.source)
    ? record.source
    : "library_pin";
  const itemId = typeof record.itemId === "string" && record.itemId.trim() ? record.itemId.trim() : null;
  return { youtubeId, title: title || youtubeId, thumbUrl, url, source, itemId };
}

export function parseStyleReferences(value: IdentityFieldValue | unknown): ThumbnailStyleReference[] {
  if (value == null || value === "") return [];
  let items: unknown[] = [];
  if (Array.isArray(value)) {
    items = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) items = parsed;
        else items = [parsed];
      } catch {
        const one = parseOne(trimmed);
        return one ? [one] : [];
      }
    } else {
      const one = parseOne(trimmed);
      return one ? [one] : [];
    }
  } else if (typeof value === "object") {
    const one = parseOne(value);
    return one ? [one] : [];
  }
  const out: ThumbnailStyleReference[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const parsed = parseOne(item);
    if (!parsed || seen.has(parsed.youtubeId)) continue;
    seen.add(parsed.youtubeId);
    out.push(parsed);
  }
  return out;
}

export function mergeStyleReferences(
  existing: ThumbnailStyleReference[],
  next: ThumbnailStyleReference,
): ThumbnailStyleReference[] {
  const without = existing.filter((item) => item.youtubeId !== next.youtubeId);
  return [...without, next];
}

export function removeStyleReference(
  existing: ThumbnailStyleReference[],
  youtubeId: string,
): ThumbnailStyleReference[] {
  return existing.filter((item) => item.youtubeId !== youtubeId);
}

export function encodedStyleReferences(refs: ThumbnailStyleReference[]): string[] {
  return refs.map(encodeStyleReference);
}

export function formatStyleReferencesNote(refs: ThumbnailStyleReference[]): string {
  if (refs.length === 0) return "";
  return refs
    .map(
      (ref) =>
        `Thumbnail Style Reference youtube:${ref.youtubeId} “${ref.title}” ${ref.thumbUrl}`,
    )
    .join("; ");
}
