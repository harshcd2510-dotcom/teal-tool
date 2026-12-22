import NextAuth, { customFetch, type Session } from "next-auth";
import Google from "next-auth/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { SIGN_IN_AUTH_PARAMS, hasYouTubeGrant } from "@/lib/youtube/scopes";
import { saveGoogleSignInTokens } from "@/lib/youtube/client";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { LOCAL_USER, localMode } from "@/lib/local-mode";

const databaseUrl = process.env.DATABASE_URL;
const GOOGLE_FETCH_TIMEOUT_MS = 30_000;

const googleFetch: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
  });

const nextAuth = NextAuth({
  trustHost: true,
  // Local mode never issues a cookie, so a fixed fallback secret is safe there.
  secret: process.env.AUTH_SECRET || (localMode() ? "teal-tool-local-mode" : undefined),
  pages: {
    error: "/auth/error",
  },
  adapter: databaseUrl
    ? DrizzleAdapter(getDb(), {
        usersTable: schema.users,
        accountsTable: schema.accounts,
        sessionsTable: schema.sessions,
        verificationTokensTable: schema.verificationTokens,
      })
    : undefined,
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      [customFetch]: googleFetch,
      // Sign-in asks for name and email only; Connect YouTube (app/actions.ts) asks for YouTube.
      authorization: { params: SIGN_IN_AUTH_PARAMS },
    }),
  ],
  session: { strategy: databaseUrl ? "database" : "jwt" },
  callbacks: {
    session({ session, user, token }) {
      if (session.user) {
        session.user.id = user?.id ?? (token.sub as string) ?? "";
      }
      return session;
    },
  },
  events: {
    async signIn({ user, account }) {
      if (!user.id) return;
      if (account && databaseUrl) {
        // Store the fresh grant before ingest reads it; Auth.js keeps the first one otherwise.
        await saveGoogleSignInTokens(account).catch((error) => {
          console.error("Failed to store refreshed Google tokens", safeErrorDetail(error));
        });
      }
      // A plain sign-in without YouTube has no channel to ingest.
      if (account && !hasYouTubeGrant(account.scope)) return;
      void inngest
        .send({
          name: "youtube/channel.connected",
          data: { userId: user.id },
        })
        .catch((error) => {
          console.error("Failed to enqueue channel ingest", safeErrorDetail(error));
        });
    },
  },
});

export const handlers = nextAuth.handlers;

let localUserReady: Promise<void> | null = null;

/** Local mode: one person on their own computer. Make sure their user row exists, once per process. */
function ensureLocalUser(): Promise<void> {
  localUserReady ??= getDb()
    .insert(schema.users)
    .values({ id: LOCAL_USER.id, name: LOCAL_USER.name })
    .onConflictDoNothing()
    .then(() => undefined)
    .catch((error) => {
      localUserReady = null;
      throw error;
    });
  return localUserReady;
}

/**
 * The signed-in person. In local mode (no Google sign-in configured) everyone who can open the app
 * is the one local user: there is no account and no sign-in screen.
 */
export async function auth(): Promise<Session | null> {
  if (!localMode()) return nextAuth.auth();
  if (!databaseUrl) return null;
  await ensureLocalUser();
  return {
    user: { id: LOCAL_USER.id, name: LOCAL_USER.name, email: null, image: null },
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

export const signIn: typeof nextAuth.signIn = (async (...args: Parameters<typeof nextAuth.signIn>) => {
  if (localMode()) redirect("/");
  return nextAuth.signIn(...args);
}) as typeof nextAuth.signIn;

export const signOut: typeof nextAuth.signOut = (async (...args: Parameters<typeof nextAuth.signOut>) => {
  if (localMode()) redirect("/");
  return nextAuth.signOut(...args);
}) as typeof nextAuth.signOut;
