"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth, signIn, signOut } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { createCompleteCut, resolveAutoTier } from "@/lib/videos/create-cut";
import { normalizeDeskInput } from "@/lib/videos/desk-input";
import { collectContextFiles, deleteContextUploads, ingestContextFiles } from "@/lib/videos/context-files";
import { isNextRedirect } from "@/lib/http/is-next-redirect";
import { unusedUploadsOnReuse } from "@/lib/videos/produce-duplicate";
import { recoverAfterProduceFailure } from "@/lib/videos/produce-failure-recovery";
import { parseLibraryAttachForm } from "@/lib/reference-library";
import { parseLengthKey, parseMemoryOn } from "@/lib/videos/production-package";
import { parseIdentityOn } from "@/lib/identity";
import { saveIdentitySettings } from "@/lib/identity/store";
import { syncChannelForUser } from "@/lib/youtube/channel-sync";
import { hasYouTubeConnected } from "@/lib/youtube/client";
import { disconnectYouTube } from "@/lib/youtube/disconnect";
import { inngest } from "@/inngest/client";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { meteredAction } from "@/lib/metering/session";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";
import { capProduceBestSize, holdProduceBest } from "@/lib/llm/best";
import { produceBestSize } from "@/lib/videos/engine-context";
import { CONNECT_YOUTUBE_AUTH_PARAMS } from "@/lib/youtube/scopes";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";

export async function signInWithGoogle() {
  await signIn("google", { redirectTo: "/" });
}

export async function connectYouTube() {
  // Not offered until Google approves the OAuth verification; a stale form lands back Home.
  if (!youtubeConnectOffered()) redirect("/");
  await signIn("google", { redirectTo: "/" }, CONNECT_YOUTUBE_AUTH_PARAMS);
}

export async function reconnectYouTubeChannel() {
  if (!youtubeConnectOffered()) redirect("/");
  await signIn(
    "google",
    { redirectTo: "/" },
    { ...CONNECT_YOUTUBE_AUTH_PARAMS, prompt: "select_account consent" },
  );
}

export async function disconnectYouTubeAction() {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  const { googleRevoked, hadGoogleToken } = await disconnectYouTube(session.user.id);
  revalidatePath("/", "layout");
  // Google still holds the grant: a later sign-in could bring YouTube back, so ask the creator to remove it.
  if (hadGoogleToken && !googleRevoked) redirect("/settings?youtube=revoke-unconfirmed");
}

export async function ensureChannelIngest() {
  const session = await auth();
  if (!session?.user?.id) return;
  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, session.user.id))
    .limit(1);
  if (channel) return;
  // Signed in without YouTube: nothing to ingest until Connect YouTube.
  if (!(await hasYouTubeConnected(session.user.id))) return;
  try {
    await inngest.send({
      name: "youtube/channel.connected",
      data: { userId: session.user.id },
    });
  } catch (error) {
    console.error("Failed to enqueue channel ingest", safeErrorDetail(error));
  }
}

export async function syncChannelAction() {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  await syncChannelForUser(session.user.id);
  revalidatePath("/");
  redirect("/");
}

export async function disconnect() {
  await signOut({ redirectTo: "/" });
}

export async function setLearnFromNonPublic(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  const enabled = String(formData.get("enabled") ?? "") === "true";
  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, session.user.id))
    .limit(1);
  if (!channel) return;
  await db
    .update(schema.channels)
    .set({ learnFromNonPublic: enabled })
    .where(eq(schema.channels.id, channel.id));
  await inngest.send({
    name: "youtube/brain.recompute",
    data: { channelId: channel.id },
  });
  revalidatePath("/");
  revalidatePath("/settings");
}

export async function makeCut(...args: Parameters<typeof makeCutImpl>): ReturnType<typeof makeCutImpl> {
  return meteredAction(() => makeCutImpl(...args), () => redirect("/?desk=limit"));
}

async function makeCutImpl(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  if (await produceBlockedMessage(session.user.id)) redirect("/?desk=limit");
  const desk = normalizeDeskInput({
    topic: String(formData.get("topic") ?? ""),
    notes: String(formData.get("notes") ?? ""),
    sourceUrl: String(formData.get("sourceUrl") ?? ""),
  });
  if (!desk) redirect("/?desk=need-input");
  const channelMemoryOn = parseMemoryOn(formData.get("channelMemory"));
  const identityOn = parseIdentityOn(formData.get("identityOn"));
  await saveIdentitySettings(session.user.id, { globalOn: identityOn });
  const lengthKey = parseLengthKey(formData.get("lengthKey"));
  const tier = resolveAutoTier();
  // Best · 15: credits are held against the new Video before its stages start. If the balance
  // can't cover it any more, the Produce runs on Auto and nothing is charged.
  const userId = session.user.id;
  const wantsBest = String(formData.get("best") ?? "") === "1";
  const ingested = await ingestContextFiles({
    files: collectContextFiles(formData),
    userId: session.user.id,
  });
  if (ingested.error) redirect(`/?desk=context-error`);
  const db = getDb();
  const [existingChannel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, session.user.id))
    .limit(1);

  let videoId: string | undefined;
  try {
    const result = await createCompleteCut({
      channelId: existingChannel?.id ?? null,
      userId: session.user.id,
      topic: desk.topic,
      notes: desk.notes,
      sourceUrl: desk.sourceUrl,
      tier,
      channelMemoryOn,
      identityOn,
      lengthKey,
      kind: "next",
      contextAttachments: ingested.attachments,
      voiceIngests: ingested.voiceIngests,
      libraryAttach: parseLibraryAttachForm(formData),
      mode: "progressive",
      beforeSchedule: wantsBest
        ? async (newVideoId) => {
            const size = capProduceBestSize(await produceBestSize(userId, newVideoId), formData.get("bestPrice"));
            await holdProduceBest(userId, newVideoId, size);
          }
        : undefined,
    });
    videoId = result.videoId;
    const unused = unusedUploadsOnReuse(Boolean(result.reused), ingested.attachments);
    if (unused.length > 0) await deleteContextUploads(unused);
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    console.error("Failed to produce cut:", safeErrorDetail(error));
    const recovery = recoverAfterProduceFailure({ videoId, error });
    if (recovery.keepProject) {
      redirect(`/videos/${recovery.videoId}`);
    }
    await deleteContextUploads(ingested.attachments);
    redirect("/?desk=error");
  }

  redirect(`/videos/${videoId}`);
}
