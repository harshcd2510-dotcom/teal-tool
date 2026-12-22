import { z } from "zod";
import { llmJson } from "../engines/schema.ts";
import { withVoiceBlock, type VoicePrompt } from "./prompt-block.ts";

/**
 * "Try your voice": the same short opening written twice, once plain and once in the creator's
 * voice, so the creator can judge the profile on their own topic before trusting it in a Produce.
 */
export const VOICE_PREVIEW_TOPIC_MAX = 160;

const openingSchema = z.object({ opening: z.string().trim().min(20).max(1600) });

const SYSTEM = `You write the spoken opening of a YouTube video: the first 20-30 seconds the creator says to camera, about 60-90 words.
Return JSON { "opening": "..." }. Spoken words only, no stage directions, no title. Make the viewer want to keep watching. Do not invent statistics, dates or quotes.`;

export async function writeVoicePreview(input: {
  topic: string;
  voice: VoicePrompt;
}): Promise<{ plain: string | null; voiced: string | null }> {
  const topic = input.topic.trim().replace(/\s+/g, " ").slice(0, VOICE_PREVIEW_TOPIC_MAX);
  const user = `Topic: ${topic}`;
  const [plain, voiced] = await Promise.all([
    llmJson({ system: SYSTEM, user, schemaName: "voicePreview", task: "script" }, openingSchema),
    llmJson(
      {
        system: withVoiceBlock(SYSTEM, input.voice),
        user,
        schemaName: "voicePreview",
        task: "script",
        keepPhrases: input.voice.keepPhrases,
      },
      openingSchema,
    ),
  ]);
  return { plain: plain?.opening ?? null, voiced: voiced?.opening ?? null };
}
