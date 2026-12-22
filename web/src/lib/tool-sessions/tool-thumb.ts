import "server-only";

import type { ThumbnailDraft } from "@/lib/engines/types";
import { imageGenerationEnabled, renderThumbnail } from "@/lib/renderers/image";
import { presignGet, r2Configured } from "@/lib/r2";
import { resolveThumbFace } from "@/lib/identity/thumb-face-server";

/**
 * The Thumbnails tool makes one thumbnail image: the top concept, rendered on the
 * usage pool like a standard Video thumbnail, or with Best as a best thumbnail (the Thumbnail tab's
 * Best · 4: credits, charged only when it renders). Stored under `thumbs/tool-<userId>/`, which account
 * deletion purges.
 */

export type ToolThumbnail = { r2Key: string | null; note?: string; url?: string | null };

export function toolThumbVideoKey(userId: string): string {
  return `tool-${userId}`;
}

export async function renderToolThumbnail(
  userId: string,
  spec: ThumbnailDraft | undefined,
  tier: "standard" | "best" = "standard",
): Promise<ToolThumbnail> {
  if (!spec) return { r2Key: null, note: "Couldn’t make a thumbnail for this. Try again." };
  if (!imageGenerationEnabled()) return { r2Key: null, note: "Thumbnail images are off right now. Try again later." };
  const result = await renderThumbnail({
    videoId: toolThumbVideoKey(userId),
    packageId: crypto.randomUUID(),
    spec: {
      promise: spec.promise,
      composition: spec.composition,
      textOnThumb: spec.textOnThumb,
      genInstructions: spec.genInstructions,
      identity: spec.identity,
    },
    tier,
    noCredits: tier === "best" ? "refuse" : "standard",
    face: await resolveThumbFace(userId),
  });
  return result.status === "ready" ? { r2Key: result.r2Key } : { r2Key: null, note: result.reason };
}

/** A short-lived link for showing the image; never stored with the run. */
export async function withToolThumbUrl<T extends { thumbnail?: ToolThumbnail }>(output: T): Promise<T> {
  const key = output.thumbnail?.r2Key;
  if (!key || !r2Configured()) return output;
  try {
    return { ...output, thumbnail: { ...output.thumbnail!, url: await presignGet(key, 3600) } };
  } catch {
    return output;
  }
}
