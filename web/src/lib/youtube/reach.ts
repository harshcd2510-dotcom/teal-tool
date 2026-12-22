import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { ctrToRatio, formatImpressions, formatStoredCtr, impressionWeightedCtr } from "./ctr";

export { ctrToRatio, formatImpressions, formatStoredCtr, impressionWeightedCtr };

export type ReachCsvRow = {
  youtubeVideoId: string;
  date: string;
  impressions: number;
  impressionsCtr: number | null;
  trafficSourceType: string;
  trafficSourceDetail: string;
};

const BROWSE_SOURCES = new Set(["browse", "yt_other_page", "subscriber", "3", "8"]);
const SEARCH_SOURCES = new Set(["search", "yt_search", "5"]);

const DATE_ALIASES = ["date", "day"];
const VIDEO_ALIASES = ["video_id", "video", "videoId"];
const IMPRESSIONS_ALIASES = ["video_thumbnail_impressions", "thumbnail_impressions", "impressions"];
const CTR_ALIASES = [
  "video_thumbnail_impressions_ctr",
  "thumbnail_impressions_ctr",
  "impressions_ctr",
  "ctr",
];
const SOURCE_TYPE_ALIASES = ["traffic_source_type", "trafficSourceType"];
const SOURCE_DETAIL_ALIASES = ["traffic_source_detail", "trafficSourceDetail"];

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < source.length; i += 1) {
    const c = source[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
        continue;
      }
      field += c;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    if (c === "\r") continue;
    field += c;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

function headerIndex(headers: string[], aliases: string[]) {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const i = normalized.indexOf(normalizeHeader(alias));
    if (i >= 0) return i;
  }
  return -1;
}

function cell(row: string[], index: number) {
  if (index < 0) return "";
  return row[index] ?? "";
}

export function parseReportDate(raw: string): string | null {
  const value = raw.trim();
  if (/^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return null;
}

export function parseOptionalNumber(raw: string): number | null {
  const value = raw.trim();
  if (value === "" || value.toLowerCase() === "null") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseImpressions(raw: string) {
  const n = parseOptionalNumber(raw);
  if (n == null) return 0;
  return Math.max(0, Math.round(n));
}

export function isBrowseTrafficSource(type: string) {
  return BROWSE_SOURCES.has(type.trim().toLowerCase());
}

export function isSearchTrafficSource(type: string) {
  return SEARCH_SOURCES.has(type.trim().toLowerCase());
}

export function isCombinedTrafficSource(type: string) {
  const key = type.trim().toLowerCase();
  return key === "combined" || key === "";
}

const SOURCE_LABELS: Record<string, string> = {
  "0": "Direct",
  "1": "Advertising",
  "3": "Browse",
  "4": "Channel pages",
  "5": "Search",
  "7": "Suggested",
  "8": "Other YouTube",
  "9": "External",
  "11": "Cards",
  "14": "Playlists",
  "17": "Notifications",
  "18": "Playlist pages",
  "20": "End screen",
  "23": "Stories",
  "24": "Shorts",
  "26": "Hashtags",
  "27": "Sound pages",
  "32": "Related",
};

export function trafficSourceLabel(type: string) {
  if (isSearchTrafficSource(type)) return "Search";
  if (isBrowseTrafficSource(type)) return "Browse";
  if (isCombinedTrafficSource(type)) return "Combined";
  const key = type.trim().toLowerCase();
  return SOURCE_LABELS[key] || type.trim() || "Unknown";
}

export function readPackagingCtrMedian(
  packagingJson: unknown,
  key: "browseCtrMedian" | "searchCtrMedian",
): number | null {
  if (!packagingJson || typeof packagingJson !== "object" || Array.isArray(packagingJson)) {
    return null;
  }
  const raw = (packagingJson as Record<string, unknown>)[key];
  if (typeof raw === "number" && Number.isFinite(raw) && raw !== 0) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed !== 0 ? parsed : null;
  }
  return null;
}

export function parseReachCsv(
  text: string,
  options?: { defaultTrafficSourceType?: string },
): ReachCsvRow[] {
  const table = parseCsv(text);
  if (table.length < 2) return [];
  const headers = table[0]!;
  const dateIdx = headerIndex(headers, DATE_ALIASES);
  const videoIdx = headerIndex(headers, VIDEO_ALIASES);
  const impressionsIdx = headerIndex(headers, IMPRESSIONS_ALIASES);
  const ctrIdx = headerIndex(headers, CTR_ALIASES);
  const typeIdx = headerIndex(headers, SOURCE_TYPE_ALIASES);
  const detailIdx = headerIndex(headers, SOURCE_DETAIL_ALIASES);
  if (dateIdx < 0 || videoIdx < 0) return [];

  const defaultType = options?.defaultTrafficSourceType ?? "combined";
  const rows: ReachCsvRow[] = [];
  for (const record of table.slice(1)) {
    const date = parseReportDate(cell(record, dateIdx));
    const youtubeVideoId = cell(record, videoIdx).trim();
    if (!date || !youtubeVideoId) continue;
    const typeRaw = cell(record, typeIdx).trim();
    const detailRaw = cell(record, detailIdx).trim();
    rows.push({
      youtubeVideoId,
      date,
      impressions: parseImpressions(cell(record, impressionsIdx)),
      impressionsCtr: ctrIdx < 0 ? null : parseOptionalNumber(cell(record, ctrIdx)),
      trafficSourceType: typeRaw || defaultType,
      trafficSourceDetail: detailRaw.toLowerCase() === "null" ? "" : detailRaw,
    });
  }
  return rows;
}

function reachKey(row: Pick<ReachCsvRow, "youtubeVideoId" | "date" | "trafficSourceType" | "trafficSourceDetail">) {
  return `${row.youtubeVideoId}\0${row.date}\0${row.trafficSourceType}\0${row.trafficSourceDetail}`;
}

/** Collapse extra CSV dimensions onto the unique reach_daily key without inventing CTR. */
export function mergeReachRows(rows: ReachCsvRow[]): ReachCsvRow[] {
  const merged = new Map<
    string,
    ReachCsvRow & { ctrNum: number; ctrDen: number; ctrUnitPercent: boolean; n: number }
  >();
  for (const row of rows) {
    const key = reachKey(row);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        ...row,
        ctrNum: 0,
        ctrDen: 0,
        ctrUnitPercent: row.impressionsCtr != null && row.impressionsCtr > 1,
        n: 1,
      });
      const created = merged.get(key)!;
      if (row.impressionsCtr != null) {
        const weight = row.impressions > 0 ? row.impressions : 1;
        created.ctrNum += ctrToRatio(row.impressionsCtr) * weight;
        created.ctrDen += weight;
        created.ctrUnitPercent = row.impressionsCtr > 1;
      }
      continue;
    }
    existing.impressions += row.impressions;
    existing.n += 1;
    if (row.impressionsCtr != null) {
      const weight = row.impressions > 0 ? row.impressions : 1;
      existing.ctrNum += ctrToRatio(row.impressionsCtr) * weight;
      existing.ctrDen += weight;
      if (row.impressionsCtr > 1) existing.ctrUnitPercent = true;
    }
  }

  return [...merged.values()].map((row) => {
    if (row.n === 1) {
      return {
        youtubeVideoId: row.youtubeVideoId,
        date: row.date,
        impressions: row.impressions,
        impressionsCtr: row.impressionsCtr,
        trafficSourceType: row.trafficSourceType,
        trafficSourceDetail: row.trafficSourceDetail,
      };
    }
    let impressionsCtr: number | null = null;
    if (row.ctrDen > 0) {
      const ratio = row.ctrNum / row.ctrDen;
      impressionsCtr = row.ctrUnitPercent ? ratio * 100 : ratio;
    }
    return {
      youtubeVideoId: row.youtubeVideoId,
      date: row.date,
      impressions: row.impressions,
      impressionsCtr,
      trafficSourceType: row.trafficSourceType,
      trafficSourceDetail: row.trafficSourceDetail,
    };
  });
}

const UPSERT_BATCH = 200;

export async function upsertReachDaily(channelId: string, rows: ReachCsvRow[]): Promise<number> {
  const merged = mergeReachRows(rows);
  if (merged.length === 0) return 0;
  const db = getDb();
  for (let i = 0; i < merged.length; i += UPSERT_BATCH) {
    const chunk = merged.slice(i, i + UPSERT_BATCH);
    await db
      .insert(schema.reachDaily)
      .values(
        chunk.map((row) => ({
          channelId,
          youtubeVideoId: row.youtubeVideoId,
          date: row.date,
          impressions: row.impressions,
          impressionsCtr: row.impressionsCtr,
          trafficSourceType: row.trafficSourceType,
          trafficSourceDetail: row.trafficSourceDetail,
        })),
      )
      .onConflictDoUpdate({
        target: [
          schema.reachDaily.channelId,
          schema.reachDaily.youtubeVideoId,
          schema.reachDaily.date,
          schema.reachDaily.trafficSourceType,
          schema.reachDaily.trafficSourceDetail,
        ],
        set: {
          impressions: sql`excluded.impressions`,
          impressionsCtr: sql`excluded.impressions_ctr`,
        },
      });
  }
  return merged.length;
}

export type ReachSourceRollup = {
  type: string;
  label: string;
  impressions: number;
  ctr: number | null;
};

export function rollupReachBySource(
  rows: Array<{
    trafficSourceType: string;
    impressions: number;
    impressionsCtr: number | null;
  }>,
): ReachSourceRollup[] {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const type = row.trafficSourceType || "combined";
    const list = groups.get(type) ?? [];
    list.push(row);
    groups.set(type, list);
  }
  return [...groups.entries()]
    .map(([type, list]) => ({
      type,
      label: trafficSourceLabel(type),
      impressions: list.reduce((sum, row) => sum + (row.impressions ?? 0), 0),
      ctr: impressionWeightedCtr(list),
    }))
    .filter((item) => item.impressions > 0)
    .sort((a, b) => b.impressions - a.impressions);
}

export function summarizeReach(
  rows: Array<{
    trafficSourceType: string;
    impressions: number;
    impressionsCtr: number | null;
  }>,
) {
  const impressions = rows.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  return {
    impressions,
    browseCtr: impressionWeightedCtr(
      rows.filter((row) => isBrowseTrafficSource(row.trafficSourceType)),
    ),
    searchCtr: impressionWeightedCtr(
      rows.filter((row) => isSearchTrafficSource(row.trafficSourceType)),
    ),
    sources: rollupReachBySource(rows),
  };
}

function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function medianStoredCtr(
  rows: Array<{ impressionsCtr: number | null }>,
): number | null {
  return median(rows.map((row) => row.impressionsCtr).filter((value): value is number => value != null));
}
