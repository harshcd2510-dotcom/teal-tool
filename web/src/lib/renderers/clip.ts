/**
 * Clip renderer plugins for clipEngine.
 * Generation is deferred — shot specs are stored, no provider spend.
 */
export const CLIP_GENERATION_ENABLED = false;

export const CLIP_RENDERERS = ["none", "runway", "kling"] as const;
export type ClipRendererId = (typeof CLIP_RENDERERS)[number];

export type ClipRenderResult =
  | { status: "deferred"; renderer: ClipRendererId; reason: string }
  | { status: "ready"; renderer: ClipRendererId; r2Key: string };

export function selectedClipRenderer(): ClipRendererId {
  const raw = process.env.TEAL_CLIP_RENDERER?.trim();
  if (raw === "runway" || raw === "kling" || raw === "none") return raw;
  return "runway";
}

export function clipGenerationBlockedMessage(result: ClipRenderResult): string | null {
  if (CLIP_GENERATION_ENABLED && result.status === "ready") return null;
  return result.status === "deferred"
    ? result.reason
    : "Clip generation is not enabled. Shot spec is stored; no provider spend.";
}

export async function renderClipShot(
  _spec: unknown,
  renderer: ClipRendererId = selectedClipRenderer(),
): Promise<ClipRenderResult> {
  void _spec;
  return {
    status: "deferred",
    renderer,
    reason: "Clip generation is not enabled. Shot spec is stored; no provider spend.",
  };
}
