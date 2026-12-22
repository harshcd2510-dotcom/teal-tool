import type { IdentityInput } from "../engines/types.ts";
import { FACE_USAGE_KEY } from "./catalog.ts";
import { formatStyleReferencesNote, parseStyleReferences, STYLE_REFERENCES_KEY } from "./style-references.ts";
import { faceUsageAllows, resolveIdentityEnabled } from "./resolve.ts";
import type {
  IdentityCard,
  IdentityEnabled,
  IdentityFieldClaim,
  IdentityFieldRecord,
  IdentitySettings,
  VideoIdentityOverride,
} from "./types.ts";

export type IdentityRefInput = { kind: "front" | "three_quarter" | "smile"; r2Key: string };

export function emptyIdentityInput(): IdentityInput {
  return {
    refs: [],
    cards: [],
    enabled: {
      global: false,
      creator: false,
      channel: false,
      thumb: false,
      script: false,
      voice: false,
    },
  };
}

export function assembleIdentityInput(input: {
  settings: IdentitySettings;
  fields: IdentityFieldRecord[];
  refs: IdentityRefInput[];
  override?: VideoIdentityOverride | null;
  channelFaceFallback?: boolean;
  /** The creator said "Looks like me" to samples made from these exact photos (lib/identity/face.ts). */
  faceApproved: boolean;
}): IdentityInput {
  const enabled = resolveIdentityEnabled(input.settings, input.override);
  if (!enabled.global && !enabled.creator && !enabled.channel && !enabled.thumb && !enabled.script && !enabled.voice) {
    return { ...emptyIdentityInput(), enabled };
  }

  const cards: IdentityFieldClaim[] = [];
  for (const field of input.fields) {
    const section = sectionForCard(field.card);
    if (!section || !enabled[section]) continue;
    cards.push({
      card: field.card,
      key: field.key,
      value: field.value,
      provenance: field.provenance,
      locked: field.locked,
    });
  }

  const thumbFace = input.fields.find((field) => field.card === "creative_thumb" && field.key === FACE_USAGE_KEY);
  const faceAllowed = faceUsageAllows(thumbFace?.value, input.channelFaceFallback !== false);
  const refs = enabled.creator && faceAllowed && input.faceApproved ? input.refs : [];

  return { refs, cards, enabled };
}

function sectionForCard(card: IdentityCard): Exclude<keyof IdentityEnabled, "global"> | null {
  if (card === "creator") return "creator";
  if (card === "channel") return "channel";
  if (card === "creative_thumb") return "thumb";
  if (card === "creative_script") return "script";
  if (card === "creative_voice") return "voice";
  return null;
}

export function identityCardsNote(identity: IdentityInput): string {
  const enabled = identity.enabled;
  if (enabled && enabled.global === false && !enabled.creator && !enabled.channel && !enabled.thumb && !enabled.script && !enabled.voice) {
    return "Identity is off for this Video. Do not use Identity cards or likeness. Video Context and general knowledge remain. This is not Memory.";
  }
  const cards = identity.cards ?? [];
  if (cards.length === 0) return "";
  const lines = cards.map((card) => {
    const value =
      card.card === "creative_thumb" && card.key === STYLE_REFERENCES_KEY
        ? formatStyleReferencesNote(parseStyleReferences(card.value))
        : formatIdentityValue(card.value);
    return `- ${card.card}.${card.key} [${card.provenance}]: ${value}`;
  });
  return `Identity cards (configured, not Memory, not channel CTR):\n${lines.join("\n")}`;
}

export function formatIdentityValue(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean).join(", ");
  if (typeof value === "string") return value.trim();
  return String(value);
}
