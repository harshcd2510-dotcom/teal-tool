export function ctrToRatio(value: number) {
  return value > 1 ? value / 100 : value;
}

/** Print a CTR that is already a percent (3.9 = 3.9%). Never treat 0.53% as a ratio. */
export function formatStoredCtr(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (value < 0.05) return null;
  return `${value.toFixed(1)}%`;
}

export function formatImpressions(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

/**
 * Clicks / impressions from stored Reach rows.
 * Always returns a percent (e.g. 3.9), never a mix of ratio vs percent across surfaces.
 */
export function impressionWeightedCtr(
  rows: Array<{ impressions: number; impressionsCtr: number | null }>,
): number | null {
  let ctrNum = 0;
  let ctrDen = 0;
  for (const row of rows) {
    if (row.impressionsCtr == null || !Number.isFinite(row.impressionsCtr)) continue;
    const weight = row.impressions > 0 ? row.impressions : 0;
    if (weight === 0) continue;
    ctrNum += ctrToRatio(row.impressionsCtr) * weight;
    ctrDen += weight;
  }
  if (ctrDen === 0) return null;
  return (ctrNum / ctrDen) * 100;
}
