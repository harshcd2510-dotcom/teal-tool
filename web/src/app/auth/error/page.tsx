import Link from "next/link";
import { signInWithGoogle } from "@/app/actions";
import { AppNav, AppShell } from "@/components/app-nav";

export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const copy = errorCopy(error);

  return (
    <>
      <AppNav current="home" />
      <AppShell>
        <main className="app-page">
          <header className="max-w-xl">
            <h1>{copy.title}</h1>
            <p className="page-sub">{copy.body}</p>
          </header>
          <div className="flex flex-wrap gap-3">
            <form action={signInWithGoogle}>
              <button className="btn-primary">Try again</button>
            </form>
            <Link href="/" className="btn-secondary">
              Back to Home
            </Link>
          </div>
        </main>
      </AppShell>
    </>
  );
}

function errorCopy(error?: string) {
  if (error === "Configuration") {
    return {
      title: "Google sign-in didn’t finish",
      body: "Google didn’t finish signing you in. This is usually a brief timeout, not a problem with your account. Try again in a few seconds.",
    };
  }
  return {
    title: "Sign-in didn’t finish",
    body: error
      ? `Something interrupted sign-in (${error}). Try again.`
      : "Something interrupted sign-in before you were signed in. Try again.",
  };
}
