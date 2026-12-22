import { fieldDef } from "../catalog.ts";
import type { IdentityCard, IdentityFieldRecord, IdentityFieldValue } from "../types.ts";

/**
 * Avatar Teal — the guided Identity interview.
 *
 * Ten short questions, most answerable with one tap, that cover what the
 * engines actually use from Identity. Steps whose fields are already filled
 * are skipped, so the creator can stop and pick up any time.
 */

export type AvatarTarget = { card: IdentityCard; key: string };

export type AvatarStep = {
  id: string;
  /** What Avatar Teal asks. Short, friendly. */
  ask: string;
  /** Where a direct answer lands. */
  target: AvatarTarget;
  /** Tap-to-answer chips. Free text is always allowed too. */
  chips?: readonly string[];
  /** Chips can be combined (list fields). */
  multi?: boolean;
  placeholder?: string;
  /** Which Identity card this step builds, for the progress UI. */
  deck: "channel" | "aura";
};

export const AVATAR_STEPS: readonly AvatarStep[] = [
  {
    id: "about",
    ask: "Let’s start easy — what’s your channel about?",
    target: { card: "channel", key: "topic" },
    placeholder: "Chess openings for beginners, budget travel in Asia…",
    deck: "channel",
  },
  {
    id: "audience",
    ask: "Who are you making it for? Picture one viewer.",
    target: { card: "channel", key: "audience" },
    placeholder: "College students who want to…",
    deck: "channel",
  },
  {
    id: "promise",
    ask: "When someone finishes one of your videos, what should they walk away with?",
    target: { card: "channel", key: "core_promise" },
    placeholder: "They can finally…",
    deck: "channel",
  },
  {
    id: "length",
    ask: "Mostly Shorts, long-form, or both?",
    target: { card: "channel", key: "longform_shorts_preference" },
    chips: ["Long-form", "Shorts", "Both"],
    deck: "channel",
  },
  {
    id: "formats",
    ask: "What kind of videos do you make? Pick any.",
    target: { card: "channel", key: "formats" },
    chips: ["Explainer", "Story", "Tutorial", "Review", "Listicle", "Commentary", "Interview"],
    multi: true,
    deck: "channel",
  },
  {
    id: "vibe",
    ask: "How do you come across on camera?",
    target: { card: "channel", key: "tone_boundaries" },
    chips: ["Calm", "Playful", "Serious", "Bold"],
    deck: "aura",
  },
  {
    id: "hook",
    ask: "How do you like to open a video?",
    target: { card: "creative_script", key: "hook_style" },
    chips: ["A question", "A bold claim", "A story", "The result"],
    deck: "aura",
  },
  {
    id: "face",
    ask: "Thumbnails — is your face on them?",
    target: { card: "creative_thumb", key: "face_usage" },
    chips: ["On", "Off", "Graphic-only"],
    deck: "aura",
  },
  {
    id: "colors",
    ask: "Any colors or visuals that just feel like *you*?",
    target: { card: "creative_thumb", key: "colors_motifs" },
    placeholder: "Navy and gold, hand-drawn arrows, neon…",
    deck: "aura",
  },
  {
    id: "never",
    ask: "Last one — anything you never want in your videos?",
    target: { card: "channel", key: "avoid" },
    chips: ["Clickbait", "Swearing", "Shocked faces", "Red arrows"],
    multi: true,
    placeholder: "Or type your own…",
    deck: "channel",
  },
] as const;

export const AVATAR_INTRO =
  "Hey, I’m **Avatar Teal**. I’ll ask a few quick questions so everything Teal makes looks and sounds like you. Tap an answer or type your own — skip anything.";

export const AVATAR_DONE =
  "That’s it — your cards are set. 🎉\n\nEverything Teal makes now starts from **your** channel, vibe and style. Add three photos on your **Creator** card if you want to be on thumbnails, and tap Edit on any card to tweak it.";

const ACKS = ["Love it.", "Nice.", "Got it.", "Perfect.", "Oh, that’s good.", "Noted.", "Great pick."];

export function templateAck(stepIndex: number): string {
  return ACKS[stepIndex % ACKS.length]!;
}

export function stepById(id: string): AvatarStep | undefined {
  return AVATAR_STEPS.find((step) => step.id === id);
}

function isFilled(value: IdentityFieldValue | undefined): boolean {
  if (value == null) return false;
  if (Array.isArray(value)) return value.length > 0;
  return String(value).trim().length > 0;
}

export function filledKeys(fields: Pick<IdentityFieldRecord, "card" | "key" | "value">[]): Set<string> {
  return new Set(fields.filter((row) => isFilled(row.value)).map((row) => `${row.card}:${row.key}`));
}

/** First step (after `afterId`, if given) whose target is still empty. */
export function nextStep(
  filled: Set<string>,
  input: { afterId?: string; skipped?: readonly string[] } = {},
): AvatarStep | null {
  const skipped = new Set(input.skipped ?? []);
  const start = input.afterId ? AVATAR_STEPS.findIndex((step) => step.id === input.afterId) + 1 : 0;
  for (let i = Math.max(0, start); i < AVATAR_STEPS.length; i += 1) {
    const step = AVATAR_STEPS[i]!;
    if (skipped.has(step.id)) continue;
    if (!filled.has(`${step.target.card}:${step.target.key}`)) return step;
  }
  return null;
}

export function progress(filled: Set<string>): { done: number; total: number } {
  const done = AVATAR_STEPS.filter((step) => filled.has(`${step.target.card}:${step.target.key}`)).length;
  return { done, total: AVATAR_STEPS.length };
}

/**
 * Snap a free answer to a field's options when it clearly matches one
 * ("i'm pretty calm" → "Calm"). Returns null when nothing matches.
 */
export function snapToOption(card: IdentityCard, key: string, answer: string): string | null {
  const options = fieldDef(card, key)?.options;
  if (!options) return null;
  const text = answer.trim().toLowerCase();
  const exact = options.find((option) => option.toLowerCase() === text);
  if (exact) return exact;
  const hits = options.filter((option) => {
    const word = option.toLowerCase().replace(/^an? /, "");
    return new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
  });
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * Deterministic write for a step's own target. Chips map straight to
 * option values; list fields split on commas; free text is trimmed.
 */
export function directValue(step: AvatarStep, answer: string): string | string[] | null {
  const text = answer.trim();
  if (!text) return null;
  const def = fieldDef(step.target.card, step.target.key);
  if (def?.kind === "list") {
    const items = text
      .split(/,|\n|;|\band\b/i)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => step.chips?.find((chip) => chip.toLowerCase() === item.toLowerCase()) ?? item);
    return items.length > 0 ? [...new Set(items)].slice(0, 12) : null;
  }
  if (def?.options) {
    return snapToOption(step.target.card, step.target.key, text) ?? text.slice(0, 120);
  }
  return text.slice(0, 300);
}

/**
 * Onboarding's first step, "Which channel is yours?" (channel context spec §8). It is not an
 * Identity field: the answer goes into My channels, so Teal can read the channel's public data.
 */
export type ChannelStep = { kind: "confirm"; ask: string; title: string } | { kind: "paste"; ask: string };

export const CHANNEL_PASTE_ASK =
  "First things first — which channel is yours? Paste your channel link or @handle. Or **skip** if you haven’t started yet.";
export const CHANNEL_PASTE_AGAIN = "No worries — paste the right channel’s link or @handle.";
export const CHANNEL_NOT_FOUND = "I couldn’t find that one. Try the channel link or its @handle.";
export const CHANNEL_SKIPPED = "All good — Identity works fine without a channel. You can add one in **Library → My channels** any time.";

export function channelConfirmAsk(title: string): string {
  return `First things first — is **${title}** your channel?`;
}

export function channelAddedReply(title: string): string {
  return `Got it — **${title}** is in your channels. Teal reads its public uploads to tailor ideas to you.`;
}

/**
 * Which channel question to open with, if any. Connected: confirm the connected channel (once).
 * Not connected: ask for a link while My channels is empty. A creator who already named a channel
 * is never asked again.
 */
export function channelStepFor(input: {
  connectedTitle: string | null;
  myChannelsCount: number;
  answered: boolean;
}): ChannelStep | null {
  if (input.answered) return null;
  if (input.connectedTitle) {
    // Only the connected channel so far: worth one confirm. More entries means they've been here.
    return input.myChannelsCount <= 1
      ? { kind: "confirm", ask: channelConfirmAsk(input.connectedTitle), title: input.connectedTitle }
      : null;
  }
  return input.myChannelsCount === 0 ? { kind: "paste", ask: CHANNEL_PASTE_ASK } : null;
}
