export type RescueCatalogRow = {
  youtubeVideoId: string;
  title: string;
  thumbUrl: string | null;
  publishedAt: Date | null;
  privacyStatus: string | null;
  viewCount: number | null;
  avgViewPercentage: number | null;
};

export function formatPublishedAt(publishedAt: Date | null) {
  if (!publishedAt) return null;
  return publishedAt.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatHold(avgViewPercentage: number | null) {
  if (avgViewPercentage == null) return null;
  return `${Math.round(avgViewPercentage)}% held`;
}

export function formatViews(viewCount: number | null) {
  if (viewCount == null) return null;
  return `${new Intl.NumberFormat("en-US").format(viewCount)} views`;
}

export function formatPrivacy(privacyStatus: string | null) {
  return privacyStatus?.trim() ? privacyStatus : "unknown";
}
