import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { inngest } from "@/inngest/client";
import { getDb, schema } from "@/lib/db";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { deletePrefix, r2Configured } from "@/lib/r2";

/**
 * Delete account (privacy policy: deleted immediately, files within 7 days).
 * Every user-owned row goes through the `user` foreign keys (all ON DELETE CASCADE; the audit test
 * in delete.test.ts fails if a new table breaks this). The AI spend ledger is the one exception: its
 * rows hold no content, only cost and token counts, so they stay for cost accounting with the user
 * link set to null and the free-text note wiped. Payment records (billing_payments, credit_pack_orders)
 * are kept for tax with the user link set to null. Live subscriptions are cancelled first.
 */
export { DELETE_CONFIRM_PHRASE, confirmMatches } from "./confirm";
export const R2_PURGE_EVENT = "account/r2.purge";

const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_REVOKE_TIMEOUT_MS = 10_000;

/** Every R2 prefix Teal writes for this creator: Identity photos, voice files, context uploads, Video thumbs. */
export function accountR2Prefixes(userId: string, videoIds: string[]): string[] {
  return [
    `identity/${userId}/`,
    `voice/${userId}/`,
    `context/${userId}/`,
    // Thumbnails tool renders (`toolThumbVideoKey`): no Video row, so they live under the creator.
    `thumbs/tool-${userId}/`,
    ...videoIds.map((id) => `thumbs/${id}/`),
  ];
}

/** Revoking the refresh token ends the whole grant, so Teal disappears from the creator's Google Account. */
export async function revokeGoogleGrant(token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(GOOGLE_REVOKE_TIMEOUT_MS),
    });
    return res.ok;
  } catch (error) {
    console.error("Google revoke failed", safeErrorDetail(error));
    return false;
  }
}

export async function purgeR2Prefixes(prefixes: string[]): Promise<void> {
  for (const prefix of prefixes) await deletePrefix(prefix);
}

/**
 * Purges prefixes still in r2_purge_queue (written in the account-deletion transaction), removing each
 * row once its files are gone; a failure is recorded and retried on the next run. Hourly cron + retries.
 */
export async function drainR2PurgeQueue(
  purge: (prefix: string) => Promise<unknown> = deletePrefix,
  only?: string[],
): Promise<{ purged: number; failed: number }> {
  const db = getDb();
  const q = schema.r2PurgeQueue;
  const rows = await db
    .select({ prefix: q.prefix })
    .from(q)
    .where(only ? inArray(q.prefix, only.length ? only : [""]) : undefined)
    .orderBy(q.createdAt)
    .limit(200);
  let purged = 0;
  let failed = 0;
  for (const { prefix } of rows) {
    try {
      await purge(prefix);
      await db.delete(q).where(eq(q.prefix, prefix));
      purged += 1;
    } catch (error) {
      failed += 1;
      await db
        .update(q)
        .set({ attempts: sql`${q.attempts} + 1`, lastError: safeErrorDetail(error).slice(0, 500) })
        .where(eq(q.prefix, prefix));
    }
  }
  return { purged, failed };
}

export type DeleteAccountDeps = {
  revoke: (token: string) => Promise<boolean>;
  purgeR2: (prefixes: string[]) => Promise<void>;
  enqueueR2: (prefixes: string[]) => Promise<void>;
  r2Configured: () => boolean;
};

const defaultDeps: DeleteAccountDeps = {
  revoke: (token) => revokeGoogleGrant(token),
  purgeR2: purgeR2Prefixes,
  enqueueR2: async (prefixes) => {
    await inngest.send({ name: R2_PURGE_EVENT, data: { prefixes } });
  },
  r2Configured,
};

export type DeleteAccountResult = {
  googleRevoked: boolean;
  /** "queued": the files are in r2_purge_queue and the hourly sweep (or the purge event) deletes them. */
  r2: "deleted" | "queued" | "skipped";
};

export async function deleteAccount(
  userId: string,
  overrides: Partial<DeleteAccountDeps> = {},
): Promise<DeleteAccountResult> {
  const deps = { ...defaultDeps, ...overrides };
  const db = getDb();

  const [user] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
  const [google] = await db
    .select({ refresh: schema.accounts.refresh_token, access: schema.accounts.access_token })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.provider, "google")));
  const videoIds = (
    await db.select({ id: schema.videos.id }).from(schema.videos).where(eq(schema.videos.userId, userId))
  ).map((row) => row.id);
  const prefixes = accountR2Prefixes(userId, videoIds);
  const r2 = deps.r2Configured();

  // Revoke first, while we still hold the token. Best effort: the token is deleted below either way.
  const token = google?.refresh ?? google?.access;
  const googleRevoked = token ? await deps.revoke(token) : false;

  await db.transaction(async (tx) => {
    await tx
      .update(schema.aiSpendEvents)
      .set({ userId: null, note: null })
      .where(eq(schema.aiSpendEvents.userId, userId));
    if (user?.email) {
      await tx.delete(schema.verificationTokens).where(eq(schema.verificationTokens.identifier, user.email));
    }
    if (videoIds.length > 0) {
      // Videos cascade from the user too; deleting them first keeps the transaction's order obvious.
      await tx.delete(schema.videos).where(inArray(schema.videos.id, videoIds));
    }
    await tx.delete(schema.users).where(eq(schema.users.id, userId));
    // Durable cleanup: committed with the delete, so the file prefixes can't be lost if R2 is down.
    if (r2) {
      await tx
        .insert(schema.r2PurgeQueue)
        .values(prefixes.map((prefix) => ({ prefix })))
        .onConflictDoNothing();
    }
  });

  if (!r2) return { googleRevoked, r2: "skipped" };
  try {
    await deps.purgeR2(prefixes);
    await db.delete(schema.r2PurgeQueue).where(inArray(schema.r2PurgeQueue.prefix, prefixes));
    return { googleRevoked, r2: "deleted" };
  } catch (error) {
    console.error("Account R2 delete failed inline; left for the purge queue", safeErrorDetail(error));
  }
  // A prompt retry; if this fails too the hourly sweep still has the queue rows.
  await deps.enqueueR2(prefixes).catch((error) => {
    console.error("Account R2 purge event could not be sent; hourly sweep will retry", safeErrorDetail(error));
  });
  return { googleRevoked, r2: "queued" };
}
