"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { importReachForChannel, type ReachImportResult } from "@/lib/youtube/import-reach";
import { formatImpressions, formatStoredCtr, summarizeReach } from "@/lib/youtube/reach";
import { safeErrorDetail } from "@/lib/log/safe-error";

export type ReachCheckState = { ok: boolean; message: string } | null;

async function importedMessage(channelId: string, imported: number) {
  const db = getDb();
  const rows = await db
    .select({
      impressions: schema.reachDaily.impressions,
      impressionsCtr: schema.reachDaily.impressionsCtr,
      trafficSourceType: schema.reachDaily.trafficSourceType,
    })
    .from(schema.reachDaily)
    .where(eq(schema.reachDaily.channelId, channelId));
  const facts = summarizeReach(rows);
  const browse = formatStoredCtr(facts.browseCtr);
  const search = formatStoredCtr(facts.searchCtr);
  const parts = [
    `Imported ${imported} Reach rows`,
    `${formatImpressions(facts.impressions)} thumbnail impressions`,
  ];
  if (browse) parts.push(`browse CTR ${browse}`);
  if (search) parts.push(`search CTR ${search}`);
  return `${parts.join(" · ")}. YouTube facts, not a forecast.`;
}

async function messageFor(result: ReachImportResult): Promise<NonNullable<ReachCheckState>> {
  switch (result.status) {
    case "no_channel":
      return { ok: false, message: "Connect YouTube in Settings first." };
    case "no_reporting_job":
      return {
        ok: false,
        message: "Reach reporting isn't set up yet. Keep YouTube connected, then try again.",
      };
    case "no_google_token":
      return { ok: false, message: "YouTube access expired. Reconnect in Settings, then try again." };
    case "no_files":
      return {
        ok: true,
        message: "No Reach files yet. YouTube usually takes ~48h after the reporting job is created.",
      };
    case "imported":
      return { ok: true, message: await importedMessage(result.channelId, result.imported) };
  }
}

export async function checkForReachFiles(
  _prev: ReachCheckState,
  _formData?: FormData,
): Promise<NonNullable<ReachCheckState>> {
  void _prev;
  void _formData;
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, message: "Sign in first." };
  }
  if (!process.env.DATABASE_URL) {
    return { ok: false, message: "Database is not configured." };
  }
  const db = getDb();
  const [channel] = await db
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.userId, session.user.id))
    .limit(1);
  if (!channel) {
    return { ok: false, message: "Connect YouTube in Settings first." };
  }
  try {
    const result = await importReachForChannel({
      userId: session.user.id,
      channelId: channel.id,
      maxReports: 8,
    });
    revalidatePath("/");
    revalidatePath("/analytics");
    return await messageFor(result);
  } catch (error) {
    console.error("checkForReachFiles", safeErrorDetail(error));
    return { ok: false, message: "Couldn't check Reach files. Try again in a minute." };
  }
}
