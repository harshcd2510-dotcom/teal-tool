/** Pure parsing for OpenRouter web-search answers (unit-tested without the network). */

export type WebCitation = { url: string; title: string; snippet: string };

const MAX_CITATIONS = 8;

/** http(s) only, no credentials, fragment dropped. Null for anything else. */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Notes plus the sources the search really returned (`message.annotations` of type url_citation).
 * Duplicate URLs collapse. Null when the answer has no text.
 */
export function parseWebSearchResponse(payload: unknown): { notes: string; citations: WebCitation[] } | null {
  const message = (payload as { choices?: Array<{ message?: { content?: unknown; annotations?: unknown } }> })?.choices?.[0]
    ?.message;
  const notes = typeof message?.content === "string" ? message.content.trim() : "";
  if (!notes) return null;
  const citations: WebCitation[] = [];
  const seen = new Set<string>();
  const annotations = Array.isArray(message?.annotations) ? message.annotations : [];
  for (const row of annotations) {
    const cite = (row as { type?: string; url_citation?: { url?: unknown; title?: unknown; content?: unknown } })?.url_citation;
    if ((row as { type?: string })?.type !== "url_citation" || !cite) continue;
    const url = safeHttpUrl(cite.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = typeof cite.title === "string" && cite.title.trim() ? cite.title.trim().slice(0, 160) : hostLabel(url);
    const snippet = typeof cite.content === "string" ? cite.content.trim().replace(/\s+/g, " ").slice(0, 600) : "";
    citations.push({ url, title, snippet });
    if (citations.length >= MAX_CITATIONS) break;
  }
  return { notes: notes.slice(0, 6000), citations };
}

export function sourceHost(url: string): string {
  return hostLabel(url);
}
