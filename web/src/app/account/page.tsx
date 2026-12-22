import Link from "next/link";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";
import { connectYouTube, disconnect, reconnectYouTubeChannel } from "@/app/actions";
import { getDb, schema } from "@/lib/db";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { DisconnectYouTubeButton } from "@/components/disconnect-youtube-button";
import { DeleteAccountForm } from "@/components/delete-account-form";
import { channelHasYouTube } from "@/lib/youtube/connection";

function initials(text: string) {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "B";
}

export default async function AccountPage() {
  const session = await auth();
  const userId = session?.user?.id;
  const [channel] = userId
    ? await getDb()
        .select({ title: schema.channels.title, youtubeDataPurgedAt: schema.channels.youtubeDataPurgedAt })
        .from(schema.channels)
        .where(eq(schema.channels.userId, userId))
        .limit(1)
    : [];
  const youtubeConnected = channelHasYouTube(channel);
  const connectOffered = youtubeConnectOffered();

  return (
    <>
      <AppNav current="account" />
      <AppShell>
        <main className="app-page settings-page">
          <header className="page-heading">
            <h1>Account</h1>
          </header>
          {!userId ? (
            <SignInPrompt
              title="You're not signed in"
              body={
                youtubeConnectOffered()
                  ? "Sign in with Google to manage your account and YouTube connection."
                  : "Sign in with Google to manage your account."
              }
            />
          ) : (
            <>
              <section className="acct-profile">
                <span className="acct-avatar is-xl" aria-hidden="true">
                  {session?.user?.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={session.user.image} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    initials(session?.user?.name ?? session?.user?.email ?? "")
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <strong>{session?.user?.name ?? "Signed in"}</strong>
                  <span>{session?.user?.email ?? "Google account"}</span>
                </div>
                <form action={disconnect}>
                  <button className="btn-secondary">Log out</button>
                </form>
              </section>

              <section className="set-group">
                <h2>Channel</h2>
                <div className="set-row">
                  <span className="set-label">
                    {youtubeConnected ? channel?.title : connectOffered ? "YouTube not connected" : "Your channel"}
                    <small>{youtubeConnected ? "YouTube connected" : connectOffered ? "Connect for channel-aware results" : "Added in Library → My channels"}</small>
                  </span>
                  <span className="set-actions">
                    {youtubeConnected ? <DisconnectYouTubeButton /> : null}
                    {connectOffered ? (
                      <form action={youtubeConnected ? reconnectYouTubeChannel : connectYouTube}>
                        <button className={youtubeConnected ? "btn-ghost" : "btn-primary"}>
                          {youtubeConnected ? "Switch channel" : "Connect YouTube"}
                        </button>
                      </form>
                    ) : youtubeConnected ? null : (
                      <Link href="/library" className="btn-ghost">
                        My channels
                      </Link>
                    )}
                  </span>
                </div>
              </section>

              <section className="set-group">
                <h2>Danger zone</h2>
                <DeleteAccountForm />
              </section>
            </>
          )}
        </main>
      </AppShell>
    </>
  );
}
