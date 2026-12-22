import type { IdentityInput } from "./types";

export function identityEngine(identity: IdentityInput) {
  const kinds = new Set(identity.refs.map((ref) => ref.kind));
  return {
    ready: kinds.has("front") && kinds.has("three_quarter") && kinds.has("smile"),
    missing: (["front", "three_quarter", "smile"] as const).filter((kind) => !kinds.has(kind)),
    skippable: true,
  };
}

/**
 * A Kit needs an explicit Publish approval when its chosen thumbnail was actually rendered with the
 * creator's face (`renderedFace` on the spec, set by the renderer). Upload consent and the Face card
 * approval are not that gate.
 */
export function publishNeedsLikenessApproval(input: { thumbSpec: unknown; likenessApprovedAt: Date | null }) {
  const spec = input.thumbSpec;
  const usesFace =
    Boolean(spec) && typeof spec === "object" && !Array.isArray(spec) && (spec as { renderedFace?: unknown }).renderedFace === true;
  return usesFace && input.likenessApprovedAt == null;
}
