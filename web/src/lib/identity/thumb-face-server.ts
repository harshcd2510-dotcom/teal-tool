import "server-only";

import type { ThumbFace } from "@/lib/renderers/image-support";
import { getProductionSettings } from "@/lib/settings/creator-settings";
import { loadIdentityForUser } from "./store.ts";
import { thumbFaceFrom } from "./thumb-face.ts";

/**
 * Resolves the face for a render at render time, with the same rules Produce uses (toggles, the Video's
 * override, "Your face", the Face card approval), so a change made after Produce is honored by Generate.
 */
export async function resolveThumbFace(userId: string, videoId?: string | null): Promise<ThumbFace | null> {
  const production = await getProductionSettings(userId);
  const identity = await loadIdentityForUser({ userId, videoId, channelFaceFallback: production.useFaceOnThumbs });
  return thumbFaceFrom(identity);
}
