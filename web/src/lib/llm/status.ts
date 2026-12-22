import { llmConfigured } from "./routes";
import { devCeilingActive } from "./spend";
import { devSpendSnapshot } from "../metering/ledger";

export async function llmStatusLabel(): Promise<string> {
  if (!llmConfigured()) return "templates (no LLM key)";
  if (devCeilingActive() && (await devSpendSnapshot()).remainingInr <= 0) {
    return "templates (₹400 LLM budget reached)";
  }
  return "LLM JSON";
}

/** Which of the person's own AI connections are set, for Settings. Names only, never values. */
export function aiConnections(env: Record<string, string | undefined> = process.env): string[] {
  const set = (name: string) => Boolean(env[name]?.trim());
  const out: string[] = [];
  if (set("OPENAI_API_KEY")) {
    const base = env.OPENAI_BASE_URL?.trim();
    out.push(base && !base.includes("api.openai.com") ? `OpenAI-compatible (${base})` : "OpenAI API key");
  }
  if (set("OPENROUTER_API_KEY")) out.push("OpenRouter API key");
  if (set("DEEPSEEK_API_KEY")) out.push("DeepSeek API key");
  if (set("GEMINI_API_KEY")) out.push("Gemini API key");
  if (set("ANTHROPIC_API_KEY")) out.push("Anthropic API key");
  if (set("YOUTUBE_DATA_API_KEY")) out.push("YouTube Data API key");
  return out;
}
