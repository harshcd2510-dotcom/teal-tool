import "server-only";

import { eq, and } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { clearGoogleAccessLost, isGoogleGrantRevoked, markGoogleAccessLost } from "@/lib/youtube/access-lost";
import { chunkIds } from "@/lib/youtube/retention-queue";
import { parseReportingCsvBytes } from "@/lib/youtube/reporting-csv";
import { hasYouTubeGrant } from "@/lib/youtube/scopes";

const DATA = "https://www.googleapis.com/youtube/v3";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";
const REPORTING = "https://youtubereporting.googleapis.com/v1";

const FETCH_TIMEOUT_MS = 15_000;
const REPORT_DOWNLOAD_TIMEOUT_MS = 60_000;

export class YoutubeApiError extends Error {
  status: number;
  body: string;

  constructor(message: string, status: number, body: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Google refused the stored grant: expired/revoked token (401/403) or a dead refresh token (invalid_grant). */
export function isGoogleAccessLost(error: unknown) {
  if (!(error instanceof YoutubeApiError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  return error.status === 400 && /invalid_grant/.test(error.body);
}

async function googleFetch(accessToken: string, url: string) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new YoutubeApiError(`YouTube API ${res.status}`, res.status, await res.text());
  }
  return res.json();
}

export async function getGoogleAccount(userId: string) {
  const db = getDb();
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.provider, "google")))
    .limit(1);
  return account ?? null;
}

/** Signed in with Google and granted YouTube (Connect YouTube), whether or not the channel row exists yet. */
export async function hasYouTubeConnected(userId: string) {
  const account = await getGoogleAccount(userId);
  return Boolean(account?.access_token) && hasYouTubeGrant(account?.scope);
}

export type SignInAccountTokens = {
  provider: string;
  providerAccountId: string;
  access_token?: string | null;
  refresh_token?: string | null;
  expires_at?: number | null;
  scope?: string | null;
  token_type?: string | null;
  id_token?: string | null;
};

/**
 * Auth.js only writes tokens when it first links an account. A later sign-in or Reconnect gets
 * fresh tokens from Google that would otherwise be dropped, leaving a revoked grant in place.
 */
export async function saveGoogleSignInTokens(account: SignInAccountTokens) {
  if (account.provider !== "google" || !account.access_token) return;
  const set: Partial<typeof schema.accounts.$inferInsert> = { access_token: account.access_token };
  if (account.refresh_token) set.refresh_token = account.refresh_token;
  if (typeof account.expires_at === "number") set.expires_at = account.expires_at;
  if (account.scope) set.scope = account.scope;
  if (account.token_type) set.token_type = account.token_type;
  if (account.id_token) set.id_token = account.id_token;
  const db = getDb();
  const updated = await db
    .update(schema.accounts)
    .set(set)
    .where(
      and(
        eq(schema.accounts.provider, account.provider),
        eq(schema.accounts.providerAccountId, account.providerAccountId),
      ),
    )
    .returning({ userId: schema.accounts.userId });
  // Fresh tokens from Google: access is back, so the revoked-access deletion clock stops.
  for (const row of updated) await clearGoogleAccessLost(row.userId);
}

export async function refreshAccessToken(account: typeof schema.accounts.$inferSelect) {
  if (!account.refresh_token) return account.access_token;
  const body = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_ID ?? "",
    client_secret: process.env.AUTH_GOOGLE_SECRET ?? "",
    refresh_token: account.refresh_token,
    grant_type: "refresh_token",
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const error = new YoutubeApiError("Token refresh failed", res.status, await res.text());
    if (isGoogleGrantRevoked(error)) await markGoogleAccessLost(account.userId);
    throw error;
  }
  const json = (await res.json()) as { access_token: string; expires_in: number };
  const db = getDb();
  await db
    .update(schema.accounts)
    .set({
      access_token: json.access_token,
      expires_at: Math.floor(Date.now() / 1000) + json.expires_in,
    })
    .where(
      and(
        eq(schema.accounts.provider, account.provider),
        eq(schema.accounts.providerAccountId, account.providerAccountId),
      ),
    );
  await clearGoogleAccessLost(account.userId);
  return json.access_token;
}

export async function getAccessToken(userId: string) {
  const account = await getGoogleAccount(userId);
  if (!account?.access_token) return null;
  // Signed in with Google but YouTube not connected: there is no YouTube token to use.
  if (!hasYouTubeGrant(account.scope)) return null;
  const exp = account.expires_at ?? 0;
  if (exp && exp * 1000 < Date.now() + 60_000) {
    return refreshAccessToken(account);
  }
  return account.access_token;
}

export async function listMineChannel(accessToken: string) {
  const json = await googleFetch(
    accessToken,
    `${DATA}/channels?part=snippet,contentDetails,statistics&mine=true`,
  );
  return json.items?.[0] ?? null;
}

export async function listPlaylistItems(accessToken: string, playlistId: string, pageToken?: string) {
  const params = new URLSearchParams({
    part: "snippet,contentDetails,status",
    playlistId,
    maxResults: "50",
  });
  if (pageToken) params.set("pageToken", pageToken);
  return googleFetch(accessToken, `${DATA}/playlistItems?${params}`);
}

export async function listMineVideosSearch(accessToken: string, pageToken?: string) {
  const params = new URLSearchParams({
    part: "id,snippet",
    forMine: "true",
    type: "video",
    order: "date",
    maxResults: "50",
  });
  if (pageToken) params.set("pageToken", pageToken);
  return googleFetch(accessToken, `${DATA}/search?${params}`);
}

export async function listVideos(accessToken: string, ids: string[]) {
  if (ids.length === 0) return { items: [] };
  const params = new URLSearchParams({
    part: "snippet,contentDetails,statistics,status,liveStreamingDetails",
    id: ids.join(","),
  });
  return googleFetch(accessToken, `${DATA}/videos?${params}`);
}

export async function queryRetention(accessToken: string, videoId: string, startDate: string, endDate: string) {
  const params = new URLSearchParams({
    ids: "channel==MINE",
    startDate,
    endDate,
    metrics: "audienceWatchRatio,relativeRetentionPerformance",
    dimensions: "elapsedVideoTimeRatio",
    filters: `video==${videoId}`,
  });
  return googleFetch(accessToken, `${ANALYTICS}?${params}`);
}

/** Video-level hold. Do not read this from an elapsed-ratio curve row. */
export async function queryAverageViewPercentage(
  accessToken: string,
  videoIds: string[],
  startDate: string,
  endDate: string,
) {
  if (videoIds.length === 0) return { rows: [], columnHeaders: [] };
  const chunks = chunkIds(videoIds);
  const merged: { columnHeaders?: Array<{ name?: string }>; rows: Array<Array<string | number>> } = {
    columnHeaders: [],
    rows: [],
  };
  for (const chunk of chunks) {
    const params = new URLSearchParams({
      ids: "channel==MINE",
      startDate,
      endDate,
      metrics: "averageViewPercentage",
      dimensions: "video",
      filters: `video==${chunk.join(",")}`,
    });
    const page = (await googleFetch(accessToken, `${ANALYTICS}?${params}`)) as {
      columnHeaders?: Array<{ name?: string }>;
      rows?: Array<Array<string | number>>;
    };
    if (page.columnHeaders?.length && merged.columnHeaders?.length === 0) {
      merged.columnHeaders = page.columnHeaders;
    }
    merged.rows.push(...(page.rows ?? []));
  }
  return merged;
}

export async function ensureReportingJob(accessToken: string, reportTypeId: string, name: string) {
  const existing = await googleFetch(accessToken, `${REPORTING}/jobs`);
  const found = existing.jobs?.find((job: { reportTypeId: string }) => job.reportTypeId === reportTypeId);
  if (found) return found;
  const res = await fetch(`${REPORTING}/jobs`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ reportTypeId, name }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new YoutubeApiError("Reporting job create failed", res.status, await res.text());
  }
  return res.json();
}

export type ReportingReport = {
  id: string;
  jobId?: string;
  startTime?: string;
  endTime?: string;
  createTime?: string;
  downloadUrl?: string;
};

const MAX_REPORTS_PER_JOB = 30;

export async function listReportingReports(accessToken: string, jobId: string): Promise<ReportingReport[]> {
  const reports: ReportingReport[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams();
    if (pageToken) params.set("pageToken", pageToken);
    const qs = params.toString();
    const json = (await googleFetch(
      accessToken,
      `${REPORTING}/jobs/${encodeURIComponent(jobId)}/reports${qs ? `?${qs}` : ""}`,
    )) as { reports?: ReportingReport[]; nextPageToken?: string };
    reports.push(...(json.reports ?? []));
    pageToken = json.nextPageToken;
  } while (pageToken);

  reports.sort((a, b) => {
    const ta = Date.parse(a.createTime ?? a.endTime ?? a.startTime ?? "") || 0;
    const tb = Date.parse(b.createTime ?? b.endTime ?? b.startTime ?? "") || 0;
    return tb - ta;
  });
  // A regenerated (backfill) report reuses its window with a newer createTime and replaces the
  // older file. Keep only the newest per window, or the older file's upsert would win.
  const seenWindows = new Set<string>();
  return reports
    .filter((report) => Boolean(report.id && report.downloadUrl))
    .filter((report) => {
      if (!report.startTime && !report.endTime) return true;
      const window = `${report.startTime ?? ""}|${report.endTime ?? ""}`;
      if (seenWindows.has(window)) return false;
      seenWindows.add(window);
      return true;
    })
    .slice(0, MAX_REPORTS_PER_JOB);
}

export async function downloadReportingCsv(accessToken: string, downloadUrl: string): Promise<string> {
  const res = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REPORT_DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new YoutubeApiError(`YouTube Reporting download ${res.status}`, res.status, await res.text());
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return parseReportingCsvBytes(buf);
}
