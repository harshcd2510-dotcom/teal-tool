import { NonRetriableError } from "inngest";
import { getAccessToken, isGoogleAccessLost } from "@/lib/youtube/client";

export type GoogleAccessStatus = "ok" | "missing" | "lost";

/** Step-safe access check: returns a status, never the token (tokens must not become step output). */
export async function googleAccessStatus(userId: string): Promise<GoogleAccessStatus> {
  try {
    return (await getAccessToken(userId)) ? "ok" : "missing";
  } catch (error) {
    if (isGoogleAccessLost(error)) return "lost";
    throw error;
  }
}

/**
 * Fetches the Google access token inside the step that uses it, so a retried step gets a fresh token
 * and the secret is never stored as step output. Lost access (revoked grant, dead refresh token) is
 * not retried.
 */
export async function withGoogleToken<T>(userId: string, fn: (token: string) => Promise<T>): Promise<T> {
  try {
    const token = await getAccessToken(userId);
    if (!token) throw new NonRetriableError("Google access token missing");
    return await fn(token);
  } catch (error) {
    if (isGoogleAccessLost(error)) {
      throw new NonRetriableError("YouTube access expired. Reconnect on Home.", { cause: error });
    }
    throw error;
  }
}
