export const VOD_CATALOG_KINDS = ["regular", "short"] as const;
export const RETENTION_QUEUE_CAP = 40;
export const AVERAGE_VIEW_PERCENTAGE_CHUNK = 50;

export function chunkIds(ids: string[], size = AVERAGE_VIEW_PERCENTAGE_CHUNK): string[][] {
  const clean = ids.filter((id) => id.length > 0);
  const out: string[][] = [];
  for (let i = 0; i < clean.length; i += size) out.push(clean.slice(i, i + size));
  return out;
}

export function isVodCatalogKind(kind: string | null | undefined) {
  return kind === "regular" || kind === "short";
}

/** Prefer regular + Shorts. Replays/livestreams fill leftover slots only. */
export function selectRetentionQueue<T extends { catalogKind?: string | null }>(
  catalog: T[],
  cap = RETENTION_QUEUE_CAP,
): T[] {
  const vod = catalog.filter((row) => isVodCatalogKind(row.catalogKind ?? null));
  const rest = catalog.filter((row) => !isVodCatalogKind(row.catalogKind ?? null));
  return [...vod, ...rest].slice(0, cap);
}

export function parseVideoAverageViewPercentage(report: {
  columnHeaders?: Array<{ name?: string }>;
  rows?: Array<Array<string | number>>;
}): Map<string, number> {
  const out = new Map<string, number>();
  const headers = (report.columnHeaders ?? []).map((item) => (item.name ?? "").toLowerCase());
  const videoIdx = headers.indexOf("video");
  const holdIdx = headers.indexOf("averageviewpercentage");
  for (const row of report.rows ?? []) {
    const videoId =
      videoIdx >= 0 ? String(row[videoIdx] ?? "") : typeof row[0] === "string" ? String(row[0]) : "";
    const raw = holdIdx >= 0 ? row[holdIdx] : row[1];
    const hold = typeof raw === "number" ? raw : Number(raw);
    if (!videoId || !Number.isFinite(hold) || hold <= 0 || hold > 100) continue;
    out.set(videoId, hold);
  }
  return out;
}
