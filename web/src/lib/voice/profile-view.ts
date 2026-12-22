import { fieldDef } from "../identity/catalog.ts";
import type { IdentityFieldRecord } from "../identity/types.ts";
import type { VoiceProfileView, VoiceTraitView } from "../../components/voice-profile-panel.tsx";
import {
  excerptId,
  VOICE_SUGGESTION_FIELDS,
  voiceSourceKey,
  type VoiceExcerptKind,
  type VoiceProfile,
  type VoiceProfileTextKey,
  type VoiceSuggestionKey,
} from "./profile.ts";
import type { VoiceProfileState } from "./profile-store.ts";

/** Fine-tune rows, in the order a writer needs them. The summary leads the panel on its own. */
const TRAIT_LABELS: Array<[key: Exclude<VoiceProfileTextKey, "summary">, label: string]> = [
  ["language", "Language"],
  ["sentences", "Sentences"],
  ["explaining", "How you explain"],
  ["tone", "Tone"],
  ["humour", "Humour"],
  ["addressesViewer", "How you talk to viewers"],
  ["openings", "How you open"],
  ["transitions", "How you move on"],
  ["closings", "How you end"],
];

const EXCERPT_LABELS: Record<VoiceExcerptKind, string> = {
  opening: "Opening",
  explaining: "Explaining",
  story: "Story",
  transition: "Moving on",
  closing: "Closing",
};

function dayLabel(date: Date): string {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

function meta(profile: VoiceProfile, builtAt: Date | null): string[] {
  const out = [
    `From ${profile.sourceCount} ${profile.sourceCount === 1 ? "sample" : "samples"}`,
    `${profile.stats.words.toLocaleString("en-US")} words`,
  ];
  if (profile.stats.wordsPerMinute != null) out.push(`about ${profile.stats.wordsPerMinute} words a minute`);
  if (builtAt) out.push(`Updated ${dayLabel(builtAt)}`);
  return out;
}

/** Server-side shape for the Identity → Voice panel. */
export function voiceProfileView(input: {
  state: VoiceProfileState | null;
  /** A build was just scheduled (no row yet). */
  building?: boolean;
  sourceIds: string[];
  voiceOn: boolean;
  fields: IdentityFieldRecord[];
}): VoiceProfileView {
  const { state } = input;
  const profile = state?.profile ?? null;
  const locked = new Set(state?.lockedKeys ?? []);
  const trait = (key: VoiceProfileTextKey, label: string): VoiceTraitView => ({
    key,
    label,
    value: profile?.[key] ?? "",
    edited: locked.has(key),
  });

  // Suggest only into empty card fields or ones Teal filled before; never over the creator's own value.
  const suggestions = profile
    ? VOICE_SUGGESTION_FIELDS.flatMap((field) => {
        const key = `${field.card}.${field.key}` as VoiceSuggestionKey;
        const value = profile.suggestions[key];
        if (!value) return [];
        const existing = input.fields.find((row) => row.card === field.card && row.key === field.key);
        if (existing && (existing.locked || existing.provenance === "creator_set")) return [];
        if (existing && String(existing.value ?? "").toLowerCase() === value.toLowerCase()) return [];
        return [{ key, label: fieldDef(field.card, field.key)?.label ?? field.key, value }];
      })
    : [];

  return {
    status: state?.status ?? (input.building ? "building" : "none"),
    stale: Boolean(state && profile && state.sourceKey !== voiceSourceKey(input.sourceIds.map((id) => ({ id })))),
    note: state?.error ?? null,
    sourceCount: input.sourceIds.length,
    voiceOn: input.voiceOn,
    profile: profile
      ? {
          basicsOnly: profile.basis === "measured",
          thin: profile.thin,
          summary: trait("summary", "How you talk"),
          traits: TRAIT_LABELS.map(([key, label]) => trait(key, label)),
          phrases: { key: "signaturePhrases", label: "Phrases you use", values: profile.signaturePhrases, edited: locked.has("signaturePhrases") },
          avoid: { key: "avoid", label: "Never", values: profile.avoid, edited: locked.has("avoid") },
          excerpts: profile.excerpts.map((row) => ({ id: excerptId(row.text), kind: EXCERPT_LABELS[row.kind] ?? "Example", text: row.text })),
          meta: meta(profile, state?.builtAt ?? null),
        }
      : null,
    suggestions,
  };
}
