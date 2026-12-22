import type { LlmTier } from "../llm/types.ts";
import { llmConfigured } from "../llm/routes.ts";

/**
 * Auto configured-vs-templates switch — not a job-class router.
 * Quality = LLM key present (engines must keep real copy). Instant = templates.
 * Job-class routing is `completeJson({ task })` + `resolveRouteChain`. No Home toggle.
 */
export function resolveAutoTier(explicit?: LlmTier): LlmTier {
  if (explicit) return explicit;
  return llmConfigured() ? "quality" : "instant";
}
