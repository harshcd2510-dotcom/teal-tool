/**
 * First-run tips (help layer, 2026-10-08). Each shows once, at the moment it is useful, and stays
 * closed on every device once the creator closes it (`creator_settings.tips_seen`).
 */
export const TIP_IDS = [
  /** Home: the three-step "How it works" strip under the composer, until the first Video. */
  "home-how",
  /** Video workspace: what the five steps, Ask Teal and the Teleprompter are, on the first Video. */
  "video-intro",
] as const;

export type TipId = (typeof TIP_IDS)[number];

export function isTipId(value: unknown): value is TipId {
  return typeof value === "string" && (TIP_IDS as readonly string[]).includes(value);
}

/** The stored list, keeping only ids this build still knows (old ids are ignored, not an error). */
export function parseTipsSeen(raw: unknown): TipId[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isTipId))];
}

/** Home shows "How it works" until the creator closes it or has made a Video. */
export function showHomeHowItWorks(input: { signedIn: boolean; seen: readonly TipId[]; videoCount: number }): boolean {
  if (!input.signedIn) return true;
  return input.videoCount === 0 && !input.seen.includes("home-how");
}
