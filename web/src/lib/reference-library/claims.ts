import type { IntelligenceBundle, IntelligenceClaim } from "../intelligence/types.ts";
import { assertReferenceClaims, withAttachedReferences } from "./boundary.ts";
import type { PublicYoutubeMetadata, ReferenceItemRecord } from "./types.ts";

export function referenceItemsToClaims(
  items: ReferenceItemRecord[],
  publicByYoutubeId: Record<string, PublicYoutubeMetadata> = {},
): IntelligenceClaim[] {
  const claims: IntelligenceClaim[] = items.map((item) => {
    const pub = item.youtubeId ? publicByYoutubeId[item.youtubeId] : undefined;
    const publicTitle = pub?.fresh ? pub.title : null;
    const label = item.title || publicTitle || item.url || "untitled reference";
    const noteBit = item.notes ? ` Creator note: ${item.notes}` : "";
    const publicBit = publicTitle
      ? ` Public title (shared expiring cache): ${publicTitle}.`
      : " Public YouTube metadata is cache-only and may be unhydrated.";
    return {
      id: `reference:${item.id}`,
      kind: "observation",
      scope: "reference",
      topic: "surface",
      text: `Reference ${item.kind} “${label}”.${publicBit}${noteBit} Never owned Channel Brain evidence.`,
      provenance: {
        sourceType: "teal_reference",
        sourceId: item.id,
        url: item.url ?? undefined,
      },
      freshness: "unknown",
      evidence: [`item=${item.id}`, `kind=${item.kind}`],
    };
  });
  assertReferenceClaims(claims);
  return claims;
}

export function mergeReferenceClaims(
  bundle: IntelligenceBundle,
  items: ReferenceItemRecord[],
  publicByYoutubeId: Record<string, PublicYoutubeMetadata> = {},
): IntelligenceBundle {
  const merged = withAttachedReferences(bundle, referenceItemsToClaims(items, publicByYoutubeId));
  return {
    ...bundle,
    claims: merged.claims,
    unknowns: merged.unknowns,
  };
}
