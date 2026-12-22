export type ClaimKind = "fact" | "observation" | "hypothesis" | "recommendation" | "unknown";

export type ClaimScope = "global" | "channel" | "reference" | "identity" | "video";

export type ClaimTopic =
  | "packaging"
  | "content"
  | "structure"
  | "surface"
  | "workflow"
  | "unknown";

export type Freshness =
  | "current_help"
  | "channel_live"
  | "historical_research"
  | "owned_upload"
  | "expired"
  | "unknown";

export type Provenance = {
  sourceType:
    | "youtube_help"
    | "youtube_analytics"
    | "youtube_catalog"
    | "teal_product"
    | "teal_lesson"
    | "teal_choice"
    | "teal_reference"
    | "creator_transcript"
    | "research_paper"
    | "unknown";
  sourceId?: string;
  url?: string;
  retrievedAt?: string;
  channelId?: string;
  userId?: string;
};

export type IntelligenceClaim = {
  id: string;
  kind: ClaimKind;
  scope: ClaimScope;
  topic: ClaimTopic;
  text: string;
  provenance: Provenance;
  freshness: Freshness;
  evidence?: string[];
};

export type IntelligenceBundle = {
  channelId: string | null;
  memoryOn: boolean;
  claims: IntelligenceClaim[];
  unknowns: IntelligenceClaim[];
};

export type RecommendationKind = "craft" | "rescue" | "packaging_pattern";

export type IntelligenceRecommendation = {
  kind: RecommendationKind;
  title: string;
  body: string;
  evidence: string[];
  claimIds: string[];
  youtubeVideoId?: string;
};

export type CatalogIntelligenceRow = {
  youtubeVideoId: string;
  title: string;
  catalogKind: "regular" | "short" | "livestream" | "replay" | "scheduled" | string;
  durationS: number | null;
  privacyStatus: string | null;
  viewCount: number | null;
  avgViewPercentage: number | null;
  publishedAt: Date | null;
  thumbUrl?: string | null;
};

export type ChannelFactInput = {
  channelId: string;
  learningVideoN: number;
  reachImpressions: number | null;
  reachImpressionsShort?: number | null;
  reachImpressionsRegular?: number | null;
  browseCtrMedian: number | null;
  searchCtrMedian: number | null;
  browseCtrMedianShort?: number | null;
  searchCtrMedianShort?: number | null;
  browseCtrMedianRegular?: number | null;
  searchCtrMedianRegular?: number | null;
  holdMedian: number | null;
  holdMedianShort?: number | null;
  holdMedianRegular?: number | null;
  holdNShort?: number | null;
  holdNRegular?: number | null;
  holdFormatsMixed?: boolean;
  durationMedianS: number | null;
  kindCounts?: Record<string, number>;
};

export type LessonInput = {
  id: string;
  kind: "packaging" | "content" | "structure";
  belief: string;
  evidenceN: number;
  confidence: "low" | "medium" | "high";
  applied?: boolean;
};
