import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { revokeGoogleGrant } from "@/lib/account/delete";
import { deleteChannelYoutubeData } from "@/lib/youtube/access-lost";
import { SIGN_IN_SCOPES } from "@/lib/youtube/scopes";

export type DisconnectYouTubeResult = { googleRevoked: boolean; hadGoogleToken: boolean; youtubeDataDeleted: boolean };

/**
 * Disconnect YouTube: revoke Teal's Google grant, forget the tokens and delete what Teal read from
 * YouTube right away. The channel row stays (the creator's Videos and channel settings hang off it),
 * marked purged; Connect YouTube refills it.
 */
export async function disconnectYouTube(
  userId: string,
  deps: { revoke: (token: string) => Promise<boolean> } = { revoke: revokeGoogleGrant },
): Promise<DisconnectYouTubeResult> {
  const db = getDb();
  const googleAccount = and(eq(schema.accounts.userId, userId), eq(schema.accounts.provider, "google"));
  const [google] = await db
    .select({ refresh: schema.accounts.refresh_token, access: schema.accounts.access_token })
    .from(schema.accounts)
    .where(googleAccount);

  // Revoke while we still hold the token. Best effort: the tokens are dropped below either way.
  const token = google?.refresh ?? google?.access;
  const googleRevoked = token ? await deps.revoke(token) : false;

  const [channel] = await db
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);

  await db.transaction(async (tx) => {
    if (google) {
      await tx
        .update(schema.accounts)
        .set({ access_token: null, refresh_token: null, expires_at: null, id_token: null, scope: SIGN_IN_SCOPES })
        .where(googleAccount);
    }
    if (channel) await deleteChannelYoutubeData(tx, channel.id);
  });

  return { googleRevoked, hadGoogleToken: Boolean(token), youtubeDataDeleted: Boolean(channel) };
}
