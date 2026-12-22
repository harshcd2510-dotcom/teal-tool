/** Engine rationale sometimes ends with a hedge line; cards keep only the reason. */
export function trimWhy(why: string | null | undefined) {
  return (why ?? "")
    .replace(/\s*This is packaging, not a retention forecast\.?/gi, "")
    .trim();
}
