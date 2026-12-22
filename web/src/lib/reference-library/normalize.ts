import type { LibraryListQuery, ReferenceItemRecord } from "./types.ts";

export const COLLECTION_NAME_MAX = 80;
export const NOTES_MAX = 4000;
export const TITLE_MAX = 200;
export const LABEL_MAX = 40;
export const LABEL_COUNT_MAX = 32;

export function normalizeCollectionName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, COLLECTION_NAME_MAX);
}

export function normalizeNotes(notes: string | null | undefined): string | null {
  const trimmed = String(notes ?? "").trim();
  if (!trimmed) return null;
  return trimmed.slice(0, NOTES_MAX);
}

export function normalizeTitle(title: string | null | undefined): string | null {
  const trimmed = String(title ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  return trimmed.slice(0, TITLE_MAX);
}

export function normalizeStyleLabels(input: string[] | string | null | undefined): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,;\n]/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw) {
    const label = part.trim().replace(/\s+/g, " ");
    if (!label) continue;
    const clipped = label.slice(0, LABEL_MAX);
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clipped);
    if (out.length >= LABEL_COUNT_MAX) break;
  }
  return out;
}

export function itemMatchesQuery(
  item: Pick<ReferenceItemRecord, "title" | "notes" | "url" | "styleLabels" | "canonicalKey" | "youtubeId" | "kind">,
  q: string,
  extra: string[] = [],
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    item.title,
    item.notes,
    item.url,
    item.canonicalKey,
    item.youtubeId,
    item.kind,
    ...item.styleLabels,
    ...extra,
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return hay.includes(needle);
}

export function filterLibraryItems(
  items: ReferenceItemRecord[],
  query: LibraryListQuery,
  extraById: Record<string, string[]> = {},
): ReferenceItemRecord[] {
  return items.filter((item) => {
    if (query.kind && item.kind !== query.kind) return false;
    if (query.collectionId && !item.collectionIds.includes(query.collectionId)) return false;
    if (query.q && !itemMatchesQuery(item, query.q, extraById[item.id])) return false;
    return true;
  });
}
