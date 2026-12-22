import type { IdentityInput } from "../engines/types.ts";
import type { ThumbFace } from "../renderers/image-support.ts";
import { fieldDef } from "./catalog.ts";
import { formatIdentityValue } from "./assemble.ts";
import { IDENTITY_KINDS } from "./kinds.ts";

/** Style card fields a face render takes verbatim (face size has its own line). */
const STYLE_KEYS = ["realistic_graphic_balance", "contrast", "background_complexity", "colors_motifs", "avoid"] as const;

/**
 * The face for one render, from Identity as it is now. `identity.refs` already holds the photos only when
 * Creator is on, "Your face" allows it and the Face card is approved (assembleIdentityInput); a face also
 * needs all three photos. Null means graphic-only.
 */
export function thumbFaceFrom(identity: IdentityInput): ThumbFace | null {
  const kinds = new Set(identity.refs.map((ref) => ref.kind));
  if (!IDENTITY_KINDS.every((kind) => kinds.has(kind))) return null;
  const thumb = (identity.cards ?? []).filter((card) => card.card === "creative_thumb");
  const value = (key: string) => formatIdentityValue(thumb.find((card) => card.key === key)?.value);
  const style = STYLE_KEYS.flatMap((key) => {
    const text = value(key);
    if (!text) return [];
    const label = fieldDef("creative_thumb", key)?.label ?? key;
    return [`${label === "Never" ? "Never include" : label}: ${text}`];
  });
  return {
    refs: IDENTITY_KINDS.map((kind) => identity.refs.find((ref) => ref.kind === kind)!),
    faceSize: value("face_dominance") || null,
    style,
  };
}
