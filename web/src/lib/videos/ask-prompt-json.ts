/** Slice arrays before stringify so Ask prompts never cut mid-key or mid-codepoint. */
export function jsonForAskPrompt(value: unknown, maxItems = 12): string {
  if (Array.isArray(value)) return JSON.stringify(value.slice(0, maxItems));
  return JSON.stringify(value);
}
