/**
 * Local mode: Teal Tool running on one person's own computer, with no sign-in.
 * It is on unless Google sign-in is configured (AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET),
 * or when TEAL_LOCAL_MODE=1 forces it on.
 */
export function localMode(env: Record<string, string | undefined> = process.env): boolean {
  if (env.TEAL_LOCAL_MODE?.trim() === "1") return true;
  if (env.TEAL_LOCAL_MODE?.trim() === "0") return false;
  return !(env.AUTH_GOOGLE_ID?.trim() && env.AUTH_GOOGLE_SECRET?.trim());
}

/** The single person in local mode. */
export const LOCAL_USER = { id: "local-user", name: "You" } as const;
