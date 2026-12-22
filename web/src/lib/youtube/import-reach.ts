import { eq } from "drizzle-orm";
import { recomputeBrain } from "@/lib/brain/recompute";
import { getDb, schema } from "@/lib/db";
import { getOwnedChannel } from "@/lib/youtube/channel-access";
import {
  downloadReportingCsv,
  ensureReportingJob,
  getAccessToken,
  isGoogleAccessLost,
  listReportingReports,
} from "@/lib/youtube/client";
import { parseReachCsv, upsertReachDaily } from "@/lib/youtube/reach";
import { safeErrorDetail } from "@/lib/log/safe-error";

export type ReachImportResult =
  | { status: "no_channel" }
  | { status: "no_reporting_job" }
  | { status: "no_google_token" }
  | { status: "no_files" }
  | { status: "imported"; imported: number; reports: number; failedReports?: number; channelId: string };

async function ensureChannelReportingJobs(channelId: string, accessToken: string) {
  const basic = await ensureReportingJob(accessToken, "channel_reach_basic_a1", "Teal Tool reach basic");
  const combined = await ensureReportingJob(
    accessToken,
    "channel_reach_combined_a1",
    "Teal Tool reach combined",
  );
  const db = getDb();
  await db
    .update(schema.channels)
    .set({
      reportingJobBasicId: basic.id ?? null,
      reportingJobCombinedId: combined.id ?? null,
    })
    .where(eq(schema.channels.id, channelId));
  return {
    reportingJobBasicId: (basic.id as string | undefined) ?? null,
    reportingJobCombinedId: (combined.id as string | undefined) ?? null,
  };
}

export async function importReachForChannel(input: {
  userId: string;
  channelId: string;
  maxReports?: number;
}): Promise<ReachImportResult> {
  const db = getDb();
  const channel = await getOwnedChannel(input.userId, input.channelId);
  if (!channel) return { status: "no_channel" };

  let token: string;
  try {
    token = (await getAccessToken(input.userId)) ?? "";
  } catch (error) {
    if (isGoogleAccessLost(error)) {
      return { status: "no_google_token" };
    }
    throw error;
  }
  if (!token) return { status: "no_google_token" };

  let jobId = channel.reportingJobCombinedId ?? channel.reportingJobBasicId;
  if (!jobId) {
    try {
      const jobs = await ensureChannelReportingJobs(channel.id, token);
      jobId = jobs.reportingJobCombinedId ?? jobs.reportingJobBasicId;
    } catch (error) {
      if (isGoogleAccessLost(error)) {
        return { status: "no_google_token" };
      }
      throw error;
    }
  }
  if (!jobId) return { status: "no_reporting_job" };

  const reports = (await listReportingReports(token, jobId)).slice(0, input.maxReports ?? 30);
  if (reports.length === 0) return { status: "no_files" };

  let imported = 0;
  let failedReports = 0;
  for (const report of reports) {
    try {
      const csv = await downloadReportingCsv(token, report.downloadUrl!);
      if (!csv.trim()) continue;
      const rows = parseReachCsv(csv, { defaultTrafficSourceType: "combined" });
      if (rows.length === 0) continue;
      imported += await upsertReachDaily(channel.id, rows);
    } catch (error) {
      failedReports += 1;
      console.error("Failed to import reach report", report.id ?? report.downloadUrl, safeErrorDetail(error));
    }
  }

  if (imported === 0) {
    if (failedReports > 0) {
      throw new Error(`Reach import failed for ${failedReports} report(s)`);
    }
    return { status: "no_files" };
  }

  await db
    .update(schema.channels)
    .set({ reachReadyAt: new Date() })
    .where(eq(schema.channels.id, channel.id));
  await recomputeBrain(channel.id);
  if (failedReports > 0) {
    throw new Error(`Reach import failed for ${failedReports} of ${reports.length} report(s)`);
  }
  return {
    status: "imported",
    imported,
    reports: reports.length,
    failedReports,
    channelId: channel.id,
  };
}
