export const YOUTUBE_READONLY =
  "https://www.googleapis.com/auth/youtube.readonly";
export const YT_ANALYTICS_READONLY =
  "https://www.googleapis.com/auth/yt-analytics.readonly";
export const YOUTUBE_FORCE_SSL =
  "https://www.googleapis.com/auth/youtube.force-ssl";

/** Google sign-in: name and email only. YouTube is asked for later, at Connect YouTube. */
export const SIGN_IN_SCOPES = ["openid", "email", "profile"].join(" ");

/** Connect YouTube: sign-in scopes plus YouTube read and analytics (the v1 grant). */
export const OAUTH_V1_SCOPES = [
  "openid",
  "email",
  "profile",
  YOUTUBE_READONLY,
  YT_ANALYTICS_READONLY,
].join(" ");

export const YOUTUBE_CONNECT_SCOPES = OAUTH_V1_SCOPES;

/**
 * Whether the Google grant stored on the account covers YouTube. A null scope means the account was
 * linked before sign-in was split, when every sign-in included YouTube.
 */
export function hasYouTubeGrant(storedScope: string | null | undefined) {
  if (storedScope == null) return true;
  return storedScope.split(/\s+/).includes(YOUTUBE_READONLY);
}

/**
 * Google authorization params. `include_granted_scopes` keeps a sign-in token covering YouTube for
 * creators who already connected, so signing in again never drops their YouTube access.
 */
export const SIGN_IN_AUTH_PARAMS = {
  scope: SIGN_IN_SCOPES,
  include_granted_scopes: "true",
} as const;

/** Connect YouTube and Reconnect: ask for YouTube, and a fresh refresh token that covers it. */
export const CONNECT_YOUTUBE_AUTH_PARAMS = {
  scope: YOUTUBE_CONNECT_SCOPES,
  include_granted_scopes: "true",
  access_type: "offline",
  prompt: "consent",
} as const;

export function hasCaptionsScope(scopes: string[]) {
  return scopes.includes(YOUTUBE_FORCE_SSL);
}
