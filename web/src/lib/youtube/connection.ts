/**
 * Whether a channel row still has YouTube behind it. A purged row (Disconnect YouTube, or 28 days after
 * Google access was lost) keeps the creator's settings and Videos but has no YouTube data.
 */
export function channelHasYouTube(channel: { youtubeDataPurgedAt: Date | null } | null | undefined): boolean {
  return Boolean(channel && !channel.youtubeDataPurgedAt);
}

/** Where a creator removes Teal's access by hand when Google didn't confirm our revoke. */
export const GOOGLE_CONNECTIONS_URL = "https://myaccount.google.com/connections";
