import { fieldDef } from "@/lib/identity";
import { getIdentitySettings, listIdentityFields } from "@/lib/identity/store";

/** Compact Identity summary for Teal's prompts (Channel Doctor, Library angles and suggestions). */
export async function identityNote(userId: string): Promise<string | undefined> {
  const settings = await getIdentitySettings(userId);
  if (!settings.globalOn) return undefined;
  const allowed = new Set([
    ...(settings.channelOn ? ["channel"] : []),
    ...(settings.thumbOn ? ["creative_thumb"] : []),
    ...(settings.scriptOn ? ["creative_script"] : []),
    ...(settings.voiceOn ? ["creative_voice"] : []),
  ]);
  const lines = (await listIdentityFields(userId))
    .filter((row) => allowed.has(row.card) && row.value != null)
    .map((row) => {
      const value = Array.isArray(row.value) ? row.value.join(", ") : String(row.value);
      return value.trim() ? `- ${fieldDef(row.card, row.key)?.label ?? row.key}: ${value.slice(0, 200)}` : null;
    })
    .filter(Boolean);
  return lines.length > 0 ? lines.join("\n") : undefined;
}
