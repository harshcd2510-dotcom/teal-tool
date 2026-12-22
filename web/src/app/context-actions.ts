"use server";

import { auth } from "@/auth";
import { getDb } from "@/lib/db";
import { safeErrorDetail } from "@/lib/log/safe-error";
import type { ContextRecentPick } from "@/lib/reference-library/context-chip";
import { ReferenceLibraryError } from "@/lib/reference-library/errors";
import { prepareMessageChannel } from "@/lib/reference-library/message-channel";
import { rememberContextPick } from "@/lib/settings/creator-settings";
import { officialPublicDataClient } from "@/lib/youtube/public-data";

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

async function signedInUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id && process.env.DATABASE_URL ? session.user.id : null;
}

/** Context chip: remember a pick under Recent on the account (any browser). */
export async function rememberContextPickAction(pick: ContextRecentPick): Promise<void> {
  const userId = await signedInUserId();
  if (!userId) return;
  if ((pick?.kind !== "collection" && pick?.kind !== "channel") || typeof pick.id !== "string") return;
  if (!pick.id || pick.id.length > 64) return;
  try {
    await rememberContextPick(userId, { kind: pick.kind, id: pick.id });
  } catch (error) {
    console.error("Context recent not saved", safeErrorDetail(error));
  }
}

/**
 * Context chip "+ Add a channel → Just this message": reads the channel's public uploads without
 * adding it to Library. The chip then posts its YouTube id with the message.
 */
export async function addMessageChannelAction(
  youtubeId: string,
): Promise<{ ok: true; youtubeId: string; title: string | null } | { error: string }> {
  const userId = await signedInUserId();
  if (!userId) return { error: "Sign in first." };
  if (!CHANNEL_ID.test(String(youtubeId))) return { error: "Pick a channel first." };
  try {
    const out = await prepareMessageChannel(getDb(), userId, youtubeId, officialPublicDataClient());
    return { ok: true, ...out };
  } catch (error) {
    if (error instanceof ReferenceLibraryError) return { error: error.message };
    console.error("Message channel failed", safeErrorDetail(error));
    return { error: "Couldn't read that channel. Try again." };
  }
}
