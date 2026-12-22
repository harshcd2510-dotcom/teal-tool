const OVERCLAIM_MARKERS = [
  /performs well/i,
  /outperforms/i,
  /comparable to browse/i,
  /ctr being comparable/i,
  /high-intent keywords?/i,
  /algorithm (will )?(love|boost|favor)/i,
  /strong (browse|search) appeal/i,
  /catalog shows strong/i,
  /strong .{0,24}hold/i,
  /audience responds/i,
  /as evidence that the audience/i,
  /\bhold\b[^.\n]{0,80}\d+(?:\.\d+)?\s*%/i,
  /\d+(?:\.\d+)?\s*%[^.\n]{0,80}\bhold\b/i,
];

export function looksLikeOverclaim(text: string): boolean {
  const withoutNegations = text.replace(/\b(?:do not|don't|never|not a)\b[^.!?\n]{0,120}/gi, "");
  return OVERCLAIM_MARKERS.some((marker) => marker.test(withoutNegations));
}

export function packageCopyIsUnsafe(packages: Array<{ title: string; why: string }>): boolean {
  const joined = packages.map((item) => `${item.title} ${item.why}`).join("\n");
  return looksLikeOverclaim(joined) || packages.some((item) => !item.why.trim());
}
