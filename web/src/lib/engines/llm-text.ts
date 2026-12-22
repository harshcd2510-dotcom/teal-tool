/** Models often return talking points as a string array. Join before schema parse. */
export function joinLlmText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .map((item) => joinLlmText(item))
      .filter(Boolean)
      .join(" ");
  }
  // An object would stringify to "[object Object]" and pass the length check. Empty → schema fails → fallback.
  if (value == null || typeof value === "object") return "";
  return String(value).trim();
}
