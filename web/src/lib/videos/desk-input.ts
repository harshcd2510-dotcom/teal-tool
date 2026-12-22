export type DeskInput = {
  topic: string;
  notes: string;
  sourceUrl: string;
};

/** Shared with POST /api/videos zod schema — enforce on server actions too. */
export const DESK_TOPIC_MAX = 240;
export const DESK_NOTES_MAX = 4000;
export const DESK_SOURCE_URL_MAX = 500;

const YT_ID = /(?:youtube\.com\/(?:watch\?[^#]*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;

function clampField(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max);
}

export function parseYoutubeVideoId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(YT_ID);
  return match?.[1] ?? null;
}

function parseHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".")) return null;
    return url;
  } catch {
    return null;
  }
}

function firstLine(text: string, max: number): string {
  const line = text.trim().split(/\n/)[0]?.trim() ?? "";
  if (line.length <= max) return line;
  return `${line.slice(0, Math.max(0, max - 1)).replace(/\s+\S*$/, "")}…`;
}

export function normalizeDeskInput(input: {
  topic?: string | null;
  notes?: string | null;
  sourceUrl?: string | null;
}): DeskInput | null {
  const topic = clampField(String(input.topic ?? "").trim(), DESK_TOPIC_MAX);
  const notes = clampField(String(input.notes ?? "").trim(), DESK_NOTES_MAX);
  const sourceUrl = clampField(String(input.sourceUrl ?? "").trim(), DESK_SOURCE_URL_MAX);
  const youtubeId = parseYoutubeVideoId(sourceUrl) ?? parseYoutubeVideoId(topic);
  const reference = parseHttpUrl(sourceUrl);
  const topicUrl = !sourceUrl && !/\s/.test(topic) ? parseHttpUrl(topic) : null;

  if (topic.length >= 3) {
    return {
      topic,
      notes,
      sourceUrl: sourceUrl || topicUrl?.toString() || "",
    };
  }
  if (youtubeId) {
    return {
      topic: `YouTube reference ${youtubeId}`,
      notes,
      sourceUrl: sourceUrl || `https://www.youtube.com/watch?v=${youtubeId}`,
    };
  }
  if (reference) {
    return {
      topic: `Reference ${reference.hostname.replace(/^www\./, "")}`,
      notes,
      sourceUrl: reference.toString(),
    };
  }
  if (notes.length >= 3) {
    return { topic: firstLine(notes, 80), notes, sourceUrl };
  }
  return null;
}
