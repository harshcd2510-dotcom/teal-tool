export function median(values: number[]): number | null {
  const clean = values.filter((value) => Number.isFinite(value));
  if (clean.length === 0) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function holdMediansByFormat(
  rows: Array<{ catalogKind?: string | null; avgViewPercentage?: number | null }>,
): {
  holdMedianShort: number | null;
  holdMedianRegular: number | null;
  holdNShort: number;
  holdNRegular: number;
  mixed: boolean;
  holdMedian: number | null;
} {
  const short = rows
    .filter((row) => row.catalogKind === "short")
    .map((row) => row.avgViewPercentage)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const regular = rows
    .filter((row) => row.catalogKind === "regular")
    .map((row) => row.avgViewPercentage)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const mixed = short.length > 0 && regular.length > 0;
  return {
    holdMedianShort: median(short),
    holdMedianRegular: median(regular),
    holdNShort: short.length,
    holdNRegular: regular.length,
    mixed,
    holdMedian: mixed ? null : median([...short, ...regular]),
  };
}
