import { eq, sql } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { isOpenRouterRoute, openRouterProviderPreferences, settleActualUsd } from "../llm/chat-payload.ts";
import { usdCost } from "../llm/spend.ts";
import { llmCallsAllowed, recordSettled } from "../metering/ledger.ts";
import type { LibraryDb } from "./store.ts";
import type { PublicYoutubeMetadata } from "./types.ts";

/** Describes a reference thumbnail's look from the image itself. Returns null when it can't. */
export type ThumbStyleDescriber = (thumbUrl: string, title: string) => Promise<string | null>;

const MAX_NOTE_CHARS = 400;
const VISION_PROMPT =
  "Describe this YouTube thumbnail's visual style so a designer could make a different thumbnail in the same style. Cover layout, faces and expressions, text (how many words, size, colour, placement), colour palette, background and contrast. One compact paragraph, under 60 words. Do not transcribe long text or name the people.";

export function visionRequestBody(model: string, thumbUrl: string, title: string): Record<string, unknown> {
  return {
    model,
    max_tokens: 300,
    temperature: 0.2,
    messages: [
      { role: "system", content: "You are a precise YouTube thumbnail design analyst." },
      {
        role: "user",
        content: [
          { type: "text", text: `${VISION_PROMPT}\nVideo title: ${title}` },
          { type: "image_url", image_url: { url: thumbUrl } },
        ],
      },
    ],
  };
}

type VisionProvider = {
  provider: "gemini" | "openai" | "openrouter";
  model: string;
  baseUrl: string;
  apiKey: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
};
type SpendEntry = Parameters<typeof recordSettled>[0];
export type VisionDeps = { allowed?: () => Promise<boolean>; record?: (entry: SpendEntry) => Promise<unknown> };

function visionProvider(): VisionProvider | null {
  const gemini = process.env.GEMINI_API_KEY?.trim();
  if (gemini) {
    return {
      provider: "gemini",
      model: process.env.TEAL_VISION_MODEL?.trim() || "gemini-2.5-flash",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: gemini,
      inputUsdPerMillion: 0.3,
      outputUsdPerMillion: 2.5,
    };
  }
  const openrouter = process.env.OPENROUTER_API_KEY?.trim();
  if (openrouter) {
    return {
      provider: "openrouter",
      model: process.env.TEAL_VISION_MODEL?.trim() || "google/gemini-2.5-flash",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: openrouter,
      inputUsdPerMillion: 0.3,
      outputUsdPerMillion: 2.5,
    };
  }
  const openai = process.env.OPENAI_API_KEY?.trim();
  if (openai) {
    return {
      provider: "openai",
      model: process.env.TEAL_VISION_MODEL?.trim() || "gpt-4.1-mini",
      baseUrl: "https://api.openai.com/v1",
      apiKey: openai,
      inputUsdPerMillion: 0.4,
      outputUsdPerMillion: 1.6,
    };
  }
  return null;
}

/** Reference thumbnails only ever come from YouTube's image CDNs; nothing else is sent out. */
const YOUTUBE_IMAGE_HOSTS = /^(i\d?\.ytimg\.com|yt\d\.ggpht\.com|yt\d\.googleusercontent\.com)$/;

export function isYoutubeImageUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && YOUTUBE_IMAGE_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Vision needs a Gemini, OpenRouter or OpenAI key (DeepSeek is text-only). Without one, or when the shared
 * LLM budget is spent, references stay title + link. Every call lands on the spend ledger (metered to the creator).
 */
export function visionDescriber(deps: VisionDeps = {}): ThumbStyleDescriber | null {
  const provider = visionProvider();
  const allowed = deps.allowed ?? llmCallsAllowed;
  const record = deps.record ?? recordSettled;
  if (!provider) return null;
  return async (thumbUrl, title) => {
    if (!isYoutubeImageUrl(thumbUrl)) return null;
    if (!(await allowed())) return null;
    const base = { provider: provider.provider, model: provider.model, task: "thumbnail" as const, tier: "instant" as const };
    const body = visionRequestBody(provider.model, thumbUrl, title);
    if (isOpenRouterRoute(provider)) {
      const prefs = openRouterProviderPreferences();
      if (prefs) body.provider = prefs;
    }
    let res: Response;
    try {
      res = await fetch(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      await record({ ...base, promptTokens: 0, completionTokens: 0, actualUsd: null, status: "error", note: "vision network" });
      return null;
    }
    if (!res.ok) {
      await record({ ...base, promptTokens: 0, completionTokens: 0, actualUsd: null, status: "error", note: `vision http ${res.status}` });
      return null;
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: unknown };
    };
    const promptTokens = json.usage?.prompt_tokens ?? 0;
    const completionTokens = json.usage?.completion_tokens ?? 0;
    const tokenUsd = usdCost({
      promptTokens,
      completionTokens,
      inputUsdPerMillion: provider.inputUsdPerMillion,
      outputUsdPerMillion: provider.outputUsdPerMillion,
    });
    const actualUsd = settleActualUsd(provider, json.usage, tokenUsd);
    await record({ ...base, promptTokens, completionTokens, actualUsd, status: "ok", note: "library thumbnail style" });
    const content = json.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim() ? content.trim().slice(0, MAX_NOTE_CHARS) : null;
  };
}

/**
 * Describe up to `max` reference thumbnails that have no note yet and cache each note on its
 * public row (it expires with the row). Failures are skipped: a missing note never blocks Produce.
 */
export async function ensureThumbStyleNotes(
  db: LibraryDb,
  rows: PublicYoutubeMetadata[],
  describer: ThumbStyleDescriber | null,
  max = 4,
): Promise<Record<string, string>> {
  const notes: Record<string, string> = {};
  let described = 0;
  for (const row of rows) {
    if (row.styleNote) {
      notes[row.youtubeId] = row.styleNote;
      continue;
    }
    if (!describer || !row.thumbUrl || row.styleNoteTried || described >= max) continue;
    described += 1;
    try {
      const note = await describer(row.thumbUrl, row.title ?? "");
      if (!note) {
        // Remember the miss so a thumbnail the model can't read isn't paid for on every Produce.
        await db
          .update(schema.youtubePublicCache)
          .set({ snippetJson: sql`coalesce(${schema.youtubePublicCache.snippetJson}, '{}'::jsonb) || '{"styleNoteMissing": true}'::jsonb` })
          .where(eq(schema.youtubePublicCache.youtubeId, row.youtubeId));
        continue;
      }
      await db
        .update(schema.youtubePublicCache)
        .set({
          snippetJson: sql`coalesce(${schema.youtubePublicCache.snippetJson}, '{}'::jsonb) || jsonb_build_object('styleNote', ${note}::text)`,
        })
        .where(eq(schema.youtubePublicCache.youtubeId, row.youtubeId));
      notes[row.youtubeId] = note;
    } catch {
      /* skip: title + link still reach the engine */
    }
  }
  return notes;
}

/** Cached notes always; new vision calls only when `describe` (the Thumbnail stage). */
export async function styleNotesFor(
  db: LibraryDb,
  rows: PublicYoutubeMetadata[],
  options: { describe: boolean; describer: ThumbStyleDescriber | null },
): Promise<Record<string, string>> {
  if (options.describe) return ensureThumbStyleNotes(db, rows, options.describer);
  const notes: Record<string, string> = {};
  for (const row of rows) if (row.styleNote) notes[row.youtubeId] = row.styleNote;
  return notes;
}
