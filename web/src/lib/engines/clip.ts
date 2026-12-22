import { brollEngine } from "./broll";
import type { ClipDraft, EngineContext } from "./types";
import { renderClipShot, selectedClipRenderer } from "@/lib/renderers/clip";

export async function clipEngine(ctx: EngineContext): Promise<ClipDraft[]> {
  const moments = await brollEngine(ctx);
  const renderer = selectedClipRenderer();
  const facePolicy = ctx.allowCreatorFaceInBroll ? "opt_in" : "default_off";
  const drafts: ClipDraft[] = moments.map((item) => ({
    ...item,
    renderer,
    facePolicy,
    renderStatus: "deferred" as const,
  }));
  await Promise.all(drafts.map((spec) => renderClipShot(spec, renderer)));
  return drafts;
}
