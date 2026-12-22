import type { EngineContext, PackageDraft, ThumbnailDraft } from "@/lib/engines/types";

export async function buildRescueGeneration(
  context: EngineContext,
  deps: {
    packageEngine: (context: EngineContext) => Promise<PackageDraft[]>;
    thumbnailEngine: (
      input: EngineContext & { packages: PackageDraft[] },
    ) => Promise<ThumbnailDraft[]>;
  },
) {
  const packages = await deps.packageEngine(context);
  const thumbnails = await deps.thumbnailEngine({ ...context, packages });
  return { packages, thumbnails };
}
