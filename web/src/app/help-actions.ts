"use server";

import { auth } from "@/auth";
import { isTipId } from "@/lib/help/tips";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { markTipSeen, resetTipsSeen } from "@/lib/settings/creator-settings";

async function signedInUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id && process.env.DATABASE_URL ? session.user.id : null;
}

/** A first-run tip was closed: keep it closed on every device. */
export async function dismissTipAction(tip: string): Promise<void> {
  const userId = await signedInUserId();
  if (!userId || !isTipId(tip)) return;
  try {
    await markTipSeen(userId, tip);
  } catch (error) {
    console.error("Tip not saved as seen", safeErrorDetail(error));
  }
}

/** Help → Show tips again. */
export async function resetTipsAction(): Promise<{ ok: boolean }> {
  const userId = await signedInUserId();
  if (!userId) return { ok: false };
  try {
    await resetTipsSeen(userId);
    return { ok: true };
  } catch (error) {
    console.error("Tips not reset", safeErrorDetail(error));
    return { ok: false };
  }
}
