import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";
import { AppNav, AppShell } from "@/components/app-nav";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { getDb, schema } from "@/lib/db";
import { ToolIcon, TOOL_TINT } from "@/components/tool-icon";
import { TOOL_SLUGS, TOOLS } from "@/lib/tools";

export default async function ToolsPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (userId && !process.env.DATABASE_URL) redirect("/");

  const channel = userId
    ? (
        await getDb()
          .select({ id: schema.channels.id })
          .from(schema.channels)
          .where(eq(schema.channels.userId, userId))
          .limit(1)
      )[0]
    : undefined;

  return (
    <>
      <AppNav current="tools" />
      <AppShell>
        <main className="app-page space-y-8">
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Tools" }]} />
          <header>
            <h1>Tools</h1>
            <p className="page-sub">One job, done fast. No full Video needed.</p>
          </header>

          <ul className="tool-grid">
            {TOOL_SLUGS.map((slug) => (
              <li key={slug}>
                <Link href={`/tools/${slug}`} className="tool-card">
                  <span className={`tool-icon ${TOOL_TINT[slug]}`}>
                    <ToolIcon slug={slug} />
                  </span>
                  <h2>{TOOLS[slug].title}</h2>
                  <p>{TOOLS[slug].subtitle}</p>
                  <span className="tool-go" aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
          {channel ? null : (
            <p className="text-sm text-[var(--text-muted)]">
              {youtubeConnectOffered()
                ? "Connect YouTube for results tuned to your channel."
                : "Add your channel to Library → My channels for results tuned to it."}
            </p>
          )}
        </main>
      </AppShell>
    </>
  );
}
