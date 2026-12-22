import { parseYoutubeVideoId } from "./desk-input.ts";

export const PUBLISH_CATALOG_LIMIT = 50;

export type PublishCatalogRow = {
  youtubeVideoId: string;
  title: string;
  publishedAt: Date | null;
};

export type PublishSection = {
  startLabel: string;
  title: string;
  fullScript: string;
  talkingPoints: string;
};

export function chaptersFromSections(
  sections: Array<{ startLabel: string; title: string }>,
) {
  return sections.map((section) => `${section.startLabel} ${section.title}`).join("\n");
}

export function publishCatalogOptionLabel(row: PublishCatalogRow) {
  return `${row.title} · ${row.youtubeVideoId}`;
}

/** Manual paste wins so an id not yet in the catalog can replace a selected row. */
export function resolveMatchYoutubeVideoId(formData: FormData): string | null {
  const pasted = String(formData.get("youtubeVideoId") ?? "").trim();
  const fromCatalog = String(formData.get("catalogYoutubeVideoId") ?? "").trim();
  const raw = pasted || fromCatalog;
  return parseYoutubeVideoId(raw);
}

/**
 * Honest sources only: the Video topic, that this cut was produced here, and
 * chapters already in the kit. Extra URLs are listed only when they were
 * actually passed in — never invented citations. SEO tags are never generated.
 */
/** Real source links only — an empty string when there are none to credit. */
export function publishSources(input: { topic: string; extraUrls?: readonly string[] }) {
  const urls = (input.extraUrls ?? []).map((url) => url.trim()).filter(Boolean);
  return urls.join("\n");
}

const DESCRIPTION_FILLER = [
  /^Topic: .*$/,
  /^Cut produced in this app\..*$/,
  /^No extra source URLs were pasted on this Video\.$/,
  /^Source URLs$/,
  /^Tags: add in Studio\. We do not generate a tag list\.$/,
];

/** Drop internal filler lines older kits wrote into the description, and headings left empty. */
export function cleanKitDescription(text: string): string {
  const kept = text.split("\n").filter((line) => !DESCRIPTION_FILLER.some((re) => re.test(line.trim())));
  const out: string[] = [];
  for (let i = 0; i < kept.length; i += 1) {
    const line = kept[i]!;
    const heading = /^(sources|tags|credits)\s*:?\s*$/i.test(line.trim());
    if (heading) {
      const next = kept.slice(i + 1).find((l) => l.trim() !== "");
      const nextIsHeading = next ? /^[A-Z][^.:]{0,40}$/.test(next.trim()) && !/^https?:/.test(next.trim()) : true;
      if (!next || (nextIsHeading && !/^https?:/.test(next.trim()))) continue;
    }
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const PUBLISH_TAGS_NOTE = "Tags: add in Studio. We do not generate a tag list.";

/** Replace (or append) the "Chapters" block of a description, keeping the creator's wording around it. */
export function replaceChaptersBlock(description: string, chapters: string): string {
  const text = description.trimEnd();
  const match = text.match(/(^|\n)Chapters\n(?:\d{1,2}:\d{2}(?::\d{2})?[^\n]*\n?)+/);
  if (!chapters.trim()) return text;
  if (match) {
    const lead = match[1] ?? "";
    return `${text.slice(0, match.index)}${lead}Chapters\n${chapters.trim()}\n${text.slice((match.index ?? 0) + match[0].length)}`.trimEnd();
  }
  return `${text}\n\nChapters\n${chapters.trim()}`;
}

/**
 * Template description (no model): a one-line summary, what the video covers, chapters and real
 * links. Never the script pasted in — the description sells the video, it does not transcribe it.
 */
export function publishDescription(input: {
  title: string;
  topic: string;
  sections: PublishSection[];
  /** One line on what the viewer gets (the Research promise). */
  summary?: string | null;
  extraUrls?: readonly string[];
  includePublishSources?: boolean;
  extraSeoTags?: boolean;
}) {
  const includePublishSources = input.includePublishSources ?? true;
  const extraSeoTags = input.extraSeoTags ?? false;
  const summary = input.summary?.trim() || input.topic.replace(/\s+/g, " ").trim().slice(0, 200);
  const covered = (input.sections.length > 1 ? input.sections.slice(1) : input.sections)
    .map((section) => section.title.trim())
    .filter(Boolean);
  const parts = [summary];
  if (covered.length) parts.push("", "In this video:", ...covered.map((title) => `• ${title}`));
  const chapters = chaptersFromSections(input.sections);
  if (chapters) parts.push("", "Chapters", chapters);
  const sources = includePublishSources
    ? publishSources({ topic: input.topic, extraUrls: input.extraUrls })
    : "";
  if (sources) parts.push("", "Sources", sources);
  void extraSeoTags; // Tags live in their own Kit block, never inside the description.
  return parts.join("\n");
}
