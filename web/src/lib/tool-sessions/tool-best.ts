import "server-only";

import { bestOffer, creditOffer, type BestOffer } from "@/lib/llm/best";
import { resolveThumbFace } from "@/lib/identity/thumb-face-server";
import { BEST_THUMB_CREDITS } from "@/lib/renderers/image-models";
import { bestThumbPrice, imageGenerationEnabled } from "@/lib/renderers/image-support";
import { TOOLS, type ToolSlug } from "@/lib/tools";

/** The Best toggle a tool shows (price + state), or null for a tool without Best. */
export async function toolBestOffer(userId: string, slug: ToolSlug): Promise<BestOffer | null> {
  const kind = TOOLS[slug].best;
  if (!kind) return null;
  if (kind === "image") {
    // The best photo model's price when the creator's face would be in the thumbnail.
    const face = await resolveThumbFace(userId).catch(() => null);
    const price = bestThumbPrice(Boolean(face));
    return creditOffer(userId, price ?? BEST_THUMB_CREDITS, imageGenerationEnabled() && price !== null);
  }
  return bestOffer(userId, kind);
}
