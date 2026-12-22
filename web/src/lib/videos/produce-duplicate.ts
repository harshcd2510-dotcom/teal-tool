import { LIBRARY_ASPECTS, type LibraryAspect } from "../reference-library/types.ts";
import type { ContextAttachment } from "./production-package.ts";

export type ProducePayloadSlice = {
  notes?: string | null;
  sourceUrl?: string | null;
  contextAttachments?: ContextAttachment[] | null;
  voiceHashes?: string[] | null;
  libraryAttach?: { itemIds: string[]; collectionIds: string[]; aspects?: Record<string, LibraryAspect[]> } | null;
};

function normalizeText(value: string | null | undefined): string | null {
  const trimmed = String(value ?? "").trim();
  return trimmed ? trimmed : null;
}

/** Fingerprint file identity without R2 keys, so a double-submit of the same files can still reuse. */
export function contextAttachmentFingerprint(
  attachments: ContextAttachment[] | null | undefined,
): string {
  const rows = (attachments ?? []).map((item) => {
    const voice = item.voice
      ? `${item.voice.format}:${item.voice.cueCount}:${item.voice.durationMs}`
      : "";
    return [item.kind, item.filename, String(item.sizeBytes), item.contentType, voice].join("\0");
  });
  rows.sort();
  return rows.join("\n");
}

export function voiceHashFingerprint(hashes: string[] | null | undefined): string {
  return [...(hashes ?? [])].map((hash) => hash.trim()).filter(Boolean).sort().join("\n");
}

export function normalizeLibrarySelection(selection: ProducePayloadSlice["libraryAttach"]) {
  const normalize = (ids: string[]) => [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort();
  const aspects: Record<string, LibraryAspect[]> = {};
  for (const [itemId, list] of Object.entries(selection?.aspects ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const kept = LIBRARY_ASPECTS.filter((aspect) => list.includes(aspect));
    if (itemId.trim() && kept.length > 0) aspects[itemId.trim()] = kept;
  }
  return { itemIds: normalize(selection?.itemIds ?? []), collectionIds: normalize(selection?.collectionIds ?? []), aspects };
}

export function isSameProducePayload(
  existing: ProducePayloadSlice,
  incoming: ProducePayloadSlice,
): boolean {
  if (normalizeText(existing.notes) !== normalizeText(incoming.notes)) return false;
  if (normalizeText(existing.sourceUrl) !== normalizeText(incoming.sourceUrl)) return false;
  if (contextAttachmentFingerprint(existing.contextAttachments) !== contextAttachmentFingerprint(incoming.contextAttachments)) {
    return false;
  }
  if (voiceHashFingerprint(existing.voiceHashes) !== voiceHashFingerprint(incoming.voiceHashes)) return false;
  if (JSON.stringify(normalizeLibrarySelection(existing.libraryAttach)) !== JSON.stringify(normalizeLibrarySelection(incoming.libraryAttach))) return false;
  return true;
}

/** Second Produce of an identical payload uploaded new objects that the reused project does not own. */
export function unusedUploadsOnReuse<T>(reused: boolean, attachments: T[]): T[] {
  return reused ? attachments : [];
}
