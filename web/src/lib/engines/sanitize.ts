const FORECAST_RE = /\+\d+(?:\.\d+)?\s*%|\bpredicted lift\b|\bctr will\b/gi;
const MAYA_MARKERS = [
  "your handoffs are",
  "walk the actual board",
  "the row where the system broke",
  "promise cascade",
  "messy stack vs one board",
];

export function stripForecastLanguage(text: string): string {
  return text
    .replace(FORECAST_RE, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

export function looksLikeMayaBoilerplate(text: string, topic: string): boolean {
  if (/\bhandoffs?\b|\bthe board\b/i.test(topic)) return false;
  const hay = text.toLowerCase();
  return MAYA_MARKERS.some((marker) => hay.includes(marker));
}
