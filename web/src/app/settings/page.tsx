import Link from "next/link";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";
import { AppNav, AppShell } from "@/components/app-nav";
import { LlmSpendMeter } from "@/components/llm-spend-meter";
import { UsageOverview } from "@/components/usage-overview";
import { ProductionDefaults } from "@/components/production-defaults";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { ThemeSelector } from "@/components/theme-selector";
import { getDb, schema } from "@/lib/db";
import { usageView } from "@/lib/metering/usage-view";
import { wantsBestThumb } from "@/lib/renderers/thumb-defaults";
import { thumbPreference } from "@/lib/videos/thumb-preference";
import { readLlmSpendSnapshot } from "@/lib/llm";
import { aiConnections } from "@/lib/llm/status";
import { labOptions, modelLabEnabled, readLabChoice } from "@/lib/llm/model-lab";
import { ModelLabPicker } from "@/components/model-lab-picker";
import { connectYouTube, setLearnFromNonPublic, reconnectYouTubeChannel } from "@/app/actions";
import { DisconnectYouTubeButton } from "@/components/disconnect-youtube-button";
import { getProductionSettings } from "@/lib/settings/creator-settings";
import { GOOGLE_CONNECTIONS_URL, channelHasYouTube } from "@/lib/youtube/connection";

const TABS = [
  ["general", "General"],
  ["preferences", "Preferences"],
  ["usage", "Usage"],
] as const;
type Tab = (typeof TABS)[number][0];

function tabFrom(value: string | string[] | undefined): Tab {
  const id = Array.isArray(value) ? value[0] : value;
  return TABS.some(([tab]) => tab === id) ? (id as Tab) : "general";
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ youtube?: string | string[]; tab?: string | string[] }>;
}) {
  const { youtube: youtubeParam, tab: tabParam } = await searchParams;
  const tab = tabFrom(tabParam);
  const session = await auth();
  const userId = session?.user?.id;
  if (userId && !process.env.DATABASE_URL) redirect("/");

  const channel = userId
    ? (
        await getDb()
          .select()
          .from(schema.channels)
          .where(eq(schema.channels.userId, userId))
          .limit(1)
      )[0]
    : undefined;

  const usage = userId && tab === "usage" ? await usageView(userId) : null;
  const thumbPref = userId && tab === "usage" ? await thumbPreference(userId) : null;
  const production = userId && tab === "preferences" ? await getProductionSettings(userId) : null;
  // A purged row (Disconnect, or 28 days after Google access was lost) keeps settings but has no YouTube.
  const youtubeConnected = channelHasYouTube(channel);
  const connectOffered = youtubeConnectOffered();

  const spend = tab === "preferences" ? await readLlmSpendSnapshot() : null;

  return (
    <>
      <AppNav current="settings" />
      <AppShell>
        <main className="app-page settings-page">
          <header className="page-heading">
            <h1>Settings</h1>
          </header>
          {userId ? (
            <nav className="segmented-tabs settings-tabs" aria-label="Settings sections">
              {TABS.map(([id, label]) => (
                <Link key={id} href={id === "general" ? "/settings" : `/settings?tab=${id}`} aria-current={tab === id ? "true" : undefined}>
                  {label}
                </Link>
              ))}
            </nav>
          ) : null}

          {tab === "general" ? (
            <section className="set-group">
              <h2>Appearance</h2>
              <div className="set-row">
                <span className="set-label">Theme</span>
                <ThemeSelector />
              </div>
            </section>
          ) : null}

          {tab === "general" ? (
            <section className="set-group">
              <h2>Your AI</h2>
              <div className="set-row">
                <span className="set-label">
                  {aiConnections().length > 0 ? aiConnections().join(" · ") : "No AI connected"}
                  <small>
                    {aiConnections().length > 0
                      ? "Set in web/.env.local. Restart the app after a change."
                      : "Everything still works with starter drafts. Add your own key in web/.env.local (see the README)."}
                  </small>
                </span>
              </div>
            </section>
          ) : null}

          {userId ? (
            <>
          {tab === "general" ? (
          <section className="set-group">
            <h2>Channel</h2>
            <div className="set-row">
              <span className="set-label">
                {youtubeConnected ? channel?.title : connectOffered ? "Not connected" : "Your channel"}
                <small>
                  {youtubeConnected
                    ? "YouTube connected"
                    : connectOffered
                      ? "Connect for channel-aware results"
                      : "Added in Library → My channels"}
                </small>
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
            {youtubeParam === "revoke-unconfirmed" && !youtubeConnected ? (
              <p className="set-note">
                YouTube data deleted. Google didn’t confirm removing Teal’s access, so remove it in your{" "}
                <a href={GOOGLE_CONNECTIONS_URL} target="_blank" rel="noreferrer">
                  Google Account
                </a>
                .
              </p>
            ) : null}
          </section>
          ) : null}

          {tab === "preferences" ? (
            <>
          {production ? (
            <section className="set-group">
              <h2>New videos</h2>
              <ProductionDefaults
                useFaceOnThumbs={production.useFaceOnThumbs}
                suggestBroll={production.suggestBroll}
                filmCopyMode={production.filmCopyMode}
                includePublishSources={production.includePublishSources}
                extraSeoTags={production.extraSeoTags}
              />
            </section>
          ) : null}
          {channel && youtubeConnected ? (
            <section className="set-group">
              <h2>Learning</h2>
              <form action={setLearnFromNonPublic} className="set-row">
                <input
                  type="hidden"
                  name="enabled"
                  value={channel.learnFromNonPublic ? "false" : "true"}
                />
                <span className="set-label">
                  Learn from unlisted and private videos
                  <small>Off: public videos only</small>
                </span>
                <button
                  role="switch"
                  aria-checked={channel.learnFromNonPublic}
                  aria-label="Learn from unlisted and private videos"
                  className="switch-btn"
                >
                  <span className="switch" aria-hidden="true" />
                </button>
              </form>
            </section>
          ) : null}
          {modelLabEnabled() ? (
            <section className="set-group">
              <h2>Model Lab</h2>
              <ModelLabPicker options={labOptions()} current={readLabChoice()} />
            </section>
          ) : null}
          {process.env.NODE_ENV === "development" && spend ? (
            <details className="id-more">
              <summary>Developer</summary>
              <LlmSpendMeter snapshot={spend} allowReset />
            </details>
          ) : null}
            </>
          ) : null}

          {tab === "usage" ? (
            <>
          {usage ? (
            <UsageOverview
              view={usage}
              bestThumb={thumbPref ? wantsBestThumb(thumbPref.plan, thumbPref.alwaysBest) : undefined}
            />
          ) : null}
            </>
          ) : null}
            </>
          ) : (
            <SignInPrompt
              title="More settings after sign-in"
              body="Sign in for your channel, defaults and usage."
            />
          )}
        </main>
      </AppShell>
    </>
  );
}
