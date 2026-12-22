import Link from "next/link";

export type SetupStep = { label: string; done: boolean };

export type SetupTask = {
  id: "youtube" | "identity" | "library";
  title: string;
  body: string;
  cta: string;
  href?: string;
  /** A server action instead of a link (Connect YouTube). */
  action?: (formData: FormData) => void | Promise<void>;
  /** Visible progress, when the task has parts (Identity). */
  steps?: SetupStep[];
};

const GLYPHS: Record<SetupTask["id"], string> = {
  youtube: "M3 8.5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM10 9.2v5.6l4.8-2.8z",
  identity: "M12 12.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0M17.5 3.5l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z",
  library: "M4 19V6M8.5 19V6M13 19l-2.6-12.5M16.5 19l3.5-13M3 19h18",
};

/**
 * Home setup: one "Get Teal ready" panel with a tile per open task, each with
 * its own colour and icon, instead of a stack of look-alike character cards. Tiles disappear as
 * tasks are done; the panel disappears with the last one.
 */
export function SetupPanel({ tasks }: { tasks: SetupTask[] }) {
  if (tasks.length === 0) return null;
  return (
    <section className="setup-panel" aria-labelledby="setup-panel-title">
      <div className="setup-panel-head">
        <h2 id="setup-panel-title">Get Teal ready</h2>
        <p>
          {tasks.length === 1 ? "One thing left." : `${tasks.length} quick things.`} Then every video starts from you.
        </p>
      </div>
      <ul className={`setup-tiles is-${tasks.length}`}>
        {tasks.map((task) => {
          const done = task.steps?.filter((step) => step.done).length ?? 0;
          const cta = (
            <>
              {task.cta} <span aria-hidden="true">→</span>
            </>
          );
          return (
            <li key={task.id} className={`setup-tile is-${task.id}`}>
              <span className="setup-glyph" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={GLYPHS[task.id]} />
                </svg>
              </span>
              <h3>{task.title}</h3>
              <p>{task.body}</p>
              {task.steps?.length ? (
                <div className="setup-progress">
                  <ol className="setup-steps">
                    {task.steps.map((step) => (
                      <li key={step.label} className={step.done ? "is-done" : undefined}>
                        <span className="setup-seg" aria-hidden="true" />
                        <span className="setup-step-label">
                          {step.done ? "✓ " : ""}
                          {step.label}
                          <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                  <span className="sr-only">
                    {done} of {task.steps.length} done
                  </span>
                </div>
              ) : null}
              <div className="setup-tile-foot">
                {task.href ? (
                  <Link href={task.href} className="setup-link">
                    {cta}
                  </Link>
                ) : (
                  <form action={task.action}>
                    <button className="setup-link">{cta}</button>
                  </form>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
