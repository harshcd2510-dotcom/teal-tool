"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { createRescuePack } from "@/lib/videos/create-rescue-pack";
import { eventForRecommendationAccepted } from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import { isNextRedirect } from "@/lib/http/is-next-redirect";
import { UsageLimitError } from "@/lib/metering/errors";
import { parseYoutubeVideoId } from "@/lib/videos/desk-input";
import { meteredAction } from "@/lib/metering/session";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";
import { safeErrorDetail } from "@/lib/log/safe-error";

export async function rescuePackage(...args: Parameters<typeof rescuePackageImpl>): ReturnType<typeof rescuePackageImpl> {
  return meteredAction(() => rescuePackageImpl(...args), () => redirect("/?desk=limit"));
}

async function rescuePackageImpl(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  if (await produceBlockedMessage(session.user.id)) redirect("/?desk=limit");
  const youtubeVideoId = parseYoutubeVideoId(String(formData.get("youtubeVideoId") ?? "").trim());
  if (!youtubeVideoId) redirect("/rescue");

  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, session.user.id))
    .limit(1);
  if (!channel) redirect("/rescue");

  try {
    const result = await createRescuePack({
      channelId: channel.id,
      userId: session.user.id,
      youtubeVideoId,
    });
    if (!result) redirect("/rescue");
    await persistTealChoiceEventsQuietly(
      [
        eventForRecommendationAccepted({
          kind: "rescue",
          identity: youtubeVideoId,
          videoId: result.videoId,
          youtubeVideoId,
          claimIds: ["craft:packaging", "craft:retention-is-content"],
        }),
      ],
      { userId: session.user.id, channelId: channel.id },
    );
    redirect(`/videos/${result.videoId}`);
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    if (error instanceof UsageLimitError) redirect("/?desk=limit");
    console.error("Failed to create rescue pack", safeErrorDetail(error));
    redirect("/rescue");
  }
}
