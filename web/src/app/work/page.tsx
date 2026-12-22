import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { WorkList } from "@/components/work-list";
import { loadMyWork } from "@/lib/work/load";
import { parseWorkFilter } from "@/lib/work/feed";

export default async function WorkPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; q?: string }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;
  if (userId && !process.env.DATABASE_URL) redirect("/");

  const { type, q } = await searchParams;
  const items = userId ? await loadMyWork(userId) : null;

  return (
    <>
      <AppNav current="work" />
      <AppShell>
        <main className="app-page space-y-8">
          <div>
            <h1>My Work</h1>
            <p className="page-sub">Every Video, chat and session, right where you left it.</p>
          </div>

          {items ? (
            <WorkList
              items={items}
              initialFilter={parseWorkFilter(type)}
              initialQuery={typeof q === "string" ? q.slice(0, 100) : ""}
            />
          ) : (
            <SignInPrompt
              title="Your work lives here"
              body="Sign in with Google to keep your Videos, Channel Doctor chats and tool sessions in one place."
            />
          )}
        </main>
      </AppShell>
    </>
  );
}
