import { signInWithGoogle } from "@/app/actions";

export function SignInPrompt({ title, body }: { title: string; body: string }) {
  return (
    <>
      <div className="signin-card">
        <h2>{title}</h2>
        <p>{body}</p>
        <form action={signInWithGoogle}>
          <button className="btn-primary">Continue with Google →</button>
        </form>
      </div>
    </>
  );
}
