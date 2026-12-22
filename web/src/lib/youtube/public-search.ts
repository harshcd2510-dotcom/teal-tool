import "server-only";

import { assertYoutubeOk, youtubeDataApiKey } from "./public-data.ts";
import { recordQuota } from "./quota.ts";

const DATA = "https://www.googleapis.com/youtube/v3";
const FETCH_TIMEOUT_MS = 15_000;

/** 1 call in the separate search.list bucket (Google quota table, 2026-09-15). Callers go through lib/reference-library/search.ts (shared cache + per-user cap). */
export async function searchChannelsByName(query: string, apiKey = youtubeDataApiKey()): Promise<string[]> {
  const q = query.trim();
  if (!apiKey || q.length < 3) return [];
  const url = `${DATA}/search?part=snippet&type=channel&maxResults=8&q=${encodeURIComponent(q)}&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  await recordQuota("search");
  await assertYoutubeOk(res);
  const json = (await res.json()) as { items?: Array<{ id?: { channelId?: string } }> };
  return (json.items ?? []).map((row) => row.id?.channelId).filter((id): id is string => Boolean(id)).slice(0, 8);
}
