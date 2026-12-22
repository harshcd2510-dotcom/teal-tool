import type { Reading } from "@/lib/reference-library/breakout";

export function ReadingChip({ reading }: { reading: Reading | null }) {
  if (!reading) return null;
  return <span className="reading-chip">{reading.label}</span>;
}
