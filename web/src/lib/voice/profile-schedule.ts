import { after } from "next/server";
import { runUnmetered } from "../metering/context.ts";
import { safeErrorDetail } from "../log/safe-error.ts";
import { rebuildVoiceProfile } from "./profile-build.ts";

/**
 * Rebuilds the voice profile after the response is sent. Unmetered: building the profile is free
 * for the creator; the scripts it shapes are metered as usual.
 */
export function scheduleVoiceProfileRebuild(userId: string): void {
  const run = () =>
    runUnmetered(() => rebuildVoiceProfile(userId)).catch((error) => {
      console.error("Voice profile rebuild failed", safeErrorDetail(error));
    });
  try {
    after(run);
  } catch {
    void run();
  }
}
