import type { IntelligenceClaim } from "./types.ts";

/** Retrieved 2026-08-20 from official YouTube Help. Not a live ranking dump. */
const RETRIEVED = "2026-08-20";

export const CRAFT_CORPUS: IntelligenceClaim[] = [
  {
    id: "craft:surfaces",
    kind: "fact",
    scope: "global",
    topic: "surface",
    text: "YouTube recommends across different surfaces. Home is primarily a personalized mix from the viewer's habits; Up Next is driven mainly by the video currently being watched; the Shorts feed is a separate personalized stream.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "16089387",
      url: "https://support.google.com/youtube/answer/16089387",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:viewer-signals",
    kind: "fact",
    scope: "global",
    topic: "surface",
    text: "YouTube's public description of recommendation signals includes watch history, search history, subscriptions, likes, dislikes, Not interested, Don't recommend channel, and satisfaction surveys. TEAL cannot see viewer surveys or another person's watch history.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "16089387",
      url: "https://support.google.com/youtube/answer/16089387",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:appeal-engagement-satisfaction",
    kind: "fact",
    scope: "global",
    topic: "content",
    text: "YouTube groups performance for recommendations into appeal (did people choose the video), engagement (did they stay), and satisfaction (did they enjoy it). Specific signals vary by format.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "16559650",
      url: "https://support.google.com/youtube/answer/16559650",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:packaging",
    kind: "fact",
    scope: "global",
    topic: "packaging",
    text: "Title and thumbnail are how the video communicates value, intrigue, and a clear expectation. They are packaging. They are not a retention score.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "16559650",
      url: "https://support.google.com/youtube/answer/16559650",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:tags-not-essential",
    kind: "fact",
    scope: "global",
    topic: "packaging",
    text: "Tags can help with common spelling mistakes. They are not essential for discovery.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "16559650",
      url: "https://support.google.com/youtube/answer/16559650",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:hook-delivers-promise",
    kind: "fact",
    scope: "global",
    topic: "structure",
    text: "The opening seconds are when viewers decide to stay or leave, for Shorts and for long-form. The intro should deliver the promise made by the title and thumbnail and get to the value quickly. YouTube does not publish a universal 20–30 second hook rule as a channel-specific fact.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "16559650",
      url: "https://support.google.com/youtube/answer/16559650",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:relative-watch-time",
    kind: "fact",
    scope: "global",
    topic: "content",
    text: "Relative watch time and absolute watch time are different. Do not treat Shorts and long-form as one ranking or one hold ladder.",
    provenance: {
      sourceType: "youtube_help",
      sourceId: "141805",
      url: "https://support.google.com/youtube/answer/141805",
      retrievedAt: RETRIEVED,
    },
    freshness: "current_help",
  },
  {
    id: "craft:ctr-is-packaging",
    kind: "fact",
    scope: "global",
    topic: "packaging",
    text: "In TEAL, thumbnail CTR from YouTube Reach is a packaging fact. It is never a forecast, never a predicted lift, and never proof that the video is high quality.",
    provenance: {
      sourceType: "teal_product",
      sourceId: "product-clarity",
    },
    freshness: "current_help",
  },
  {
    id: "craft:retention-is-content",
    kind: "fact",
    scope: "global",
    topic: "content",
    text: "Audience retention / average view percentage is a content fact. It does not tell TEAL what the next title should be, and it does not justify a CTR prediction.",
    provenance: {
      sourceType: "teal_product",
      sourceId: "product-clarity",
    },
    freshness: "current_help",
  },
  {
    id: "craft:unknown-ranking",
    kind: "unknown",
    scope: "global",
    topic: "unknown",
    text: "TEAL does not know YouTube's live ranking function, candidate generation internals, or unpublished policy changes. Fill those gaps with silence, not folklore.",
    provenance: {
      sourceType: "teal_product",
      sourceId: "intelligence-core",
    },
    freshness: "unknown",
  },
  {
    id: "craft:historical-2016-recsys",
    kind: "fact",
    scope: "global",
    topic: "surface",
    text: "Covington et al. 2016 described a two-stage (candidate generation + ranking) YouTube recommendation system. That paper is historical research. It is not a description of YouTube's current ranking.",
    provenance: {
      sourceType: "research_paper",
      sourceId: "covington-2016",
      url: "https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/45530.pdf",
      retrievedAt: RETRIEVED,
    },
    freshness: "historical_research",
  },
];

const FOLKLORE_BANNED = [
  /tags are essential/i,
  /algorithm (will )?(boost|suppress)/i,
  /\+\s*18\s*%/,
  /ctr forecast/i,
];

export function assertCraftCorpusHonest() {
  for (const claim of CRAFT_CORPUS) {
    for (const banned of FOLKLORE_BANNED) {
      if (banned.test(claim.text) && claim.id !== "craft:hook-delivers-promise") {
        throw new Error(`Craft corpus folklore in ${claim.id}: ${claim.text}`);
      }
    }
    if (claim.id === "craft:hook-delivers-promise" && !/does not publish a universal 20/.test(claim.text)) {
      throw new Error("Hook claim must refuse the 20–30s folklore as channel fact.");
    }
    if (claim.freshness === "historical_research" && !/historical/i.test(claim.text)) {
      throw new Error(`${claim.id} must be labeled historical in the claim text.`);
    }
    if (claim.scope !== "global") {
      throw new Error(`${claim.id} must stay global.`);
    }
  }
}

export function globalCraftClaims(options?: { includeHistorical?: boolean }): IntelligenceClaim[] {
  const includeHistorical = options?.includeHistorical === true;
  return CRAFT_CORPUS.filter((claim) => includeHistorical || claim.freshness !== "historical_research");
}
