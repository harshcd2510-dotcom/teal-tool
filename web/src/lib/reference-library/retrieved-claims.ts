import type { IntelligenceClaim } from "../intelligence/types.ts";
import { assertReferenceClaims } from "./boundary.ts";
import type { RetrievedLibraryHit } from "./types.ts";

export function retrievedHitsToClaims(hits: RetrievedLibraryHit[]): IntelligenceClaim[] {
  const claims: IntelligenceClaim[] = hits.map((hit) => {
    const label = hit.title || hit.url || "untitled reference";
    const noteBit = hit.notes ? ` Creator note: ${hit.notes}` : "";
    const channelBit = hit.channelTitle ? ` Channel: ${hit.channelTitle}.` : "";
    return {
      id: `reference-hit:${hit.source}:${hit.itemId ?? hit.youtubeId ?? label}`,
      kind: "observation",
      scope: "reference",
      topic: "surface",
      text: `Library ${hit.source} “${label}”.${channelBit} Public metadata is shared expiring cache only.${noteBit} Never owned Channel Brain evidence.`,
      provenance: {
        sourceType: "teal_reference",
        sourceId: hit.itemId ?? hit.youtubeId ?? undefined,
        url: hit.url ?? undefined,
      },
      freshness: hit.publishedAt ? "historical_research" : "unknown",
      evidence: [`source=${hit.source}`, hit.youtubeId ? `yt=${hit.youtubeId}` : "no-yt"],
    };
  });
  assertReferenceClaims(claims);
  return claims;
}
