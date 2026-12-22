import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

export async function getOwnedChannel(userId: string, channelId: string) {
  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(and(eq(schema.channels.id, channelId), eq(schema.channels.userId, userId)))
    .limit(1);
  return channel ?? null;
}
