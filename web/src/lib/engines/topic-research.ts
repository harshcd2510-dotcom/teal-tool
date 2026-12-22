import { identityCardsNote } from "@/lib/identity/assemble";
import type { IntelligenceBundle } from "@/lib/intelligence/types";
import type { LlmTier } from "@/lib/llm/types";
import type { RetrievedLibraryHit } from "@/lib/reference-library/types";
import { webResearch, type WebResearch } from "@/lib/research/web-search";
import {
  buildTopicResearch,
  isYoutubeUrl,
  learnHasContent,
  learnResultSchema,
  lensResultSchema,
  libraryVideoSeeds,
  numberResearchSources,
  topicResearchPayload,
  videoCandidates,
  webVideoSeeds,
  type FacetNotes,
  type TopicResearch,
} from "@/lib/research/topic-report";
import type { WebCitation } from "@/lib/research/web-citations";
import { oneLinePromise } from "@/lib/videos/package-builders";
import { llmJson } from "./schema";
import type { IdentityInput } from "./types";

/**
 * Research tool: research a topic before making a video, the way big YouTubers
 * do. Three focused web searches run together (the topic; news, debates and myths; videos already on
 * YouTube), then two model calls run together: one teaches the topic, one looks at it as a video
 * (hooks, myths, debates, viewer questions, existing videos, angles and a short "should you make it").
 * Not Produce Research: that stage writes one Video's brief; this is the research before any Video.
 */

type Facet = { key: "topic" | "debate" | "youtube"; heading: string; query: (topic: string, year: number) => string; system: string };

const FACETS: Facet[] = [
  {
    key: "topic",
    heading: "The topic",
    query: (topic) => `${topic} — background, how it works, history, key facts and numbers, real stories and examples`,
    system: `You research a topic for a YouTube creator before they make a video about it.
Search the web and write research notes:
- what it is and how it works, in plain words
- the history and the key dates
- the key people and organisations
- concrete facts and numbers, each with the site it came from
- real stories, examples and case studies
- short quotable lines from real people (say who said it)
Prefer primary, reputable and recent sources. Never invent a number, a quote or a source.
Plain text, at most 500 words.`,
  },
  {
    key: "debate",
    heading: "News, debates and myths",
    query: (topic, year) => `${topic} — latest news and developments ${year}, criticism, controversy, debate, common myths and misconceptions`,
    system: `You research a topic for a YouTube creator before they make a video about it.
Search the web and write research notes:
- what is new about it in the last year, with dates
- where experts or the public disagree, and each side's best argument
- criticism and controversy
- common myths and misconceptions, and what is actually true
- questions people keep asking about it
Prefer primary, reputable and recent sources. Never invent a number, a quote or a source.
Plain text, at most 450 words.`,
  },
  {
    key: "youtube",
    heading: "On YouTube",
    query: (topic) => `YouTube videos about ${topic}`,
    system: `You look for YouTube videos that already cover a topic.
Search for videos on youtube.com about it. For each video you find, one line: the title, the channel and what it covers.
Only real videos from the search results. Plain text, at most 250 words.`,
  },
];

const LEARN_SYSTEM = `You are Teal's research desk for YouTube creators. A creator is about to make a video and needs to understand this topic deeply first, the way top explainer and documentary YouTubers research: what it is, how it works, how it happened, who is involved, the real numbers, the stories and what is new. Write research they can read in ten minutes and then explain on camera with confidence.
Rules:
- JSON shape: { "overview", "sections": [ { "heading", "body", "sources": [] } ], "terms": [ { "term", "meaning" } ], "timeline": [ { "when", "what", "source" } ], "facts": [ { "text", "kind", "source" } ], "stories": [ { "title", "text", "source" } ], "people": [ { "name", "who" } ], "quotes": [ { "text", "who", "source" } ], "latest": [ { "when", "what", "source" } ] }
- overview: two or three sentences: the short version of the topic. Teach the subject; do not describe a video.
- sections: 3-6 sections that together explain the topic fully, in the order someone new should learn it (context, then how it works or what happened, then why it matters, then where it stands now). heading: under 60 characters. body: one to three short paragraphs separated by a blank line. sources: the numbers of the sources the section draws on.
- terms: up to 6 terms a viewer must understand, each with a plain one-line meaning. Only jargon the topic actually needs.
- timeline: the key dated events in order, only when the topic has a history or a story. source is required.
- facts: up to 10 of the most useful concrete facts and numbers. kind is Fact or Stat. source: the number of the source that contains it.
- stories: up to 4 real stories, examples or case studies (specific people, places, moments) that could carry a segment. title under 60 characters.
- people: up to 6 key people or organisations, and who they are in one line.
- quotes: up to 5 short lines real people said, with who said it, only from a numbered source.
- latest: developments from roughly the last year, dated, each with a source. Empty if the sources have nothing recent.
- Every number, statistic, date and quote needs a numbered source. Never state one from memory. Never invent a source, a quote, a statistic or a URL. Never write URLs; cite by number.
- Leave a list empty when you have nothing solid for it. Everything must be specific to THIS topic: no generic YouTube advice, no filler, no restating the prompt.
- Plain words, for someone smart who is new to the topic.`;

const LENS_SYSTEM = `You are Teal, helping a YouTube creator turn topic research into a video. The topic explanation is written separately; your job is the YouTube lens: what will hook viewers, what they get wrong, where people disagree, what they ask, what to show, what to double-check, what already exists on YouTube and which angles are worth making. Then, briefly, whether this video is worth making for this creator.
Rules:
- JSON shape: { "hooks": [ { "text", "why", "source" } ], "myths": [ { "myth", "truth", "source" } ], "debates": [ { "question", "sides": [ { "side", "case" } ], "source" } ], "questions": [], "visuals": [], "checkFirst": [], "videos": [ { "ref", "covers", "gap" } ], "angles": [ { "title", "pitch", "promise" } ], "brief": { "promise", "angle", "audience", "points": [] }, "verdict": { "call", "headline", "for": [], "against": [] } }
- hooks: up to 5 surprising, counter-intuitive or high-stakes facts from the numbered sources that would make a viewer stop scrolling. text: the fact. why: one line on why it hooks. source is required.
- myths: up to 5 common misconceptions about this topic and what is actually true.
- debates: up to 3 real disagreements, each with 2-3 sides and each side's best case, in fair words.
- questions: up to 8 questions real viewers ask about this.
- visuals: up to 6 specific things worth showing on screen (a chart, a map, a document, footage, a demo) that the research points to.
- checkFirst: up to 5 claims that are disputed, outdated or thinly sourced: things to verify before saying them on camera.
- videos: from the existing videos (V1, V2 …), only the ones genuinely about this topic; skip the rest entirely. covers: what it covers, in one line, from its title and snippet (you have not watched it). gap: what it leaves out that this creator could own, or "".
- angles: 3-5 distinct angles for this creator's video. title: a working title under 70 characters. pitch: one sentence on the take and why it differs from what already exists. promise: one line under 100 characters: what the viewer walks away with.
- brief: the video you would make from this research for this creator (the thumbnail, script and description are written from it). promise: one line under 100 characters, what the viewer walks away with; never the topic repeated back. angle: one sentence, the specific take. audience: who it is for, specifically, or "". points: the 3-6 points the video must land, in order, without statistics.
- verdict: call is "make" (strong topic, go), "sharpen" (worth making with a sharper angle), "wait" (the timing or the evidence is not there yet) or "skip" (not worth it for this creator). headline: one sentence. for and against: up to 4 short reasons each, grounded in the research, the existing videos and the creator's channel. There is no YouTube search volume or view data here: say so when it matters. Never predict views, CTR or growth. Never invent numbers.
- Leave a list empty when you have nothing solid for it. Specific to THIS topic only. Never write URLs; cite by number.`;

/** What the take may know about the creator's channel: Identity cards and channel-scoped claims. */
export function researchChannelNote(input: { identity: IdentityInput; intelligence: IntelligenceBundle }): string {
  const cards = identityCardsNote(input.identity).slice(0, 1500);
  const claims = input.intelligence.claims
    .filter((claim) => claim.scope !== "global")
    .slice(0, 12)
    .map((claim) => `- ${claim.text}`)
    .join("\n")
    .slice(0, 2500);
  const lines = [cards, claims ? `What Teal knows about the channel:\n${claims}` : ""].filter(Boolean);
  return lines.length
    ? `${lines.join("\n")}\nNever estimate this channel's private numbers (CTR, retention, watch time).`
    : "Nothing is known about the creator's channel: judge the topic on its own and say channel fit is unknown.";
}

export async function topicResearchEngine(input: {
  topic: string;
  notes?: string | null;
  sourceUrl?: string | null;
  channelNote: string;
  libraryHits?: RetrievedLibraryHit[];
  ownChannelTitles?: string[];
  tier?: LlmTier;
  now?: Date;
}): Promise<TopicResearch> {
  const now = input.now ?? new Date();
  const query = oneLinePromise(input.topic, 200) || input.topic.trim().slice(0, 200);
  const results = await Promise.all(
    FACETS.map((facet) => webResearch(facet.query(query, now.getUTCFullYear()), { system: facet.system })),
  );
  const ran = FACETS.map((facet, index) => ({ facet, web: results[index] })).filter(
    (row): row is { facet: Facet; web: WebResearch } => row.web != null,
  );

  // Text sources from the topic searches; every YouTube link (from any search) is an existing video.
  const textCitations: WebCitation[] = ran.filter((row) => row.facet.key !== "youtube").flatMap((row) => row.web.citations);
  const allCitations = ran.flatMap((row) => row.web.citations);
  const sources = numberResearchSources({ citations: textCitations, sourceUrl: input.sourceUrl, notes: input.notes });
  const nByUrl = new Map(sources.filter((row) => row.url).map((row) => [row.url!, row.n]));
  const facets: FacetNotes[] = ran
    .filter((row) => row.facet.key !== "youtube")
    .map((row) => ({
      heading: row.facet.heading,
      notes: row.web.notes,
      cites: row.web.citations
        .filter((cite) => !isYoutubeUrl(cite.url))
        .map((cite) => nByUrl.get(cite.url))
        .filter((n): n is number => n != null),
    }));
  const youtubeNotes = ran.find((row) => row.facet.key === "youtube")?.web.notes ?? null;
  const videos = videoCandidates({
    library: libraryVideoSeeds({ topic: input.topic, hits: input.libraryHits ?? [], ownChannelTitles: input.ownChannelTitles ?? [] }),
    web: webVideoSeeds(allCitations, input.sourceUrl),
  });

  const today = now.toISOString().slice(0, 10);
  const [learn, lens] = await Promise.all([
    llmJson(
      {
        system: LEARN_SYSTEM,
        user: topicResearchPayload({ topic: input.topic, notes: input.notes, today, sources, facets }),
        schemaName: "topicResearchLearn",
        task: "research",
        tier: input.tier,
      },
      learnResultSchema,
    ),
    llmJson(
      {
        system: LENS_SYSTEM,
        user: topicResearchPayload({
          topic: input.topic,
          notes: input.notes,
          today,
          sources,
          facets,
          videos,
          youtubeNotes,
          channelNote: input.channelNote,
        }),
        schemaName: "topicResearchLens",
        task: "research",
        tier: input.tier,
      },
      lensResultSchema,
    ),
  ]);

  return buildTopicResearch({
    topic: input.topic,
    sources,
    videos,
    learn: learnHasContent(learn) ? learn : null,
    lens,
    facets,
    searches: ran.length,
    now,
  });
}
