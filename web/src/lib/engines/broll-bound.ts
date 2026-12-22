export function boundBrollToSections<T extends { sectionIdx: number }>(
  moments: T[],
  sectionCount: number,
): T[] {
  const n = Math.max(1, sectionCount);
  return moments.filter((item) => Number.isInteger(item.sectionIdx) && item.sectionIdx >= 0 && item.sectionIdx < n);
}
