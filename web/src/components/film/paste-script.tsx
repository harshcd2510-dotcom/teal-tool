"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FilmMode, type FilmSection } from "@/components/film-mode";
import { PASTED_SCRIPT_KEY, parsePastedScript } from "@/lib/film/paste-script";

const PLACEHOLDER = `# Hook
Most people waste their first ten seconds. Here's how not to.

# The idea
Say the one thing your video is about, in one breath.

# Close
If this helped, the next video goes one step further.`;

function readSaved(): string {
  try {
    return localStorage.getItem(PASTED_SCRIPT_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Paste screen: the script is kept in localStorage and never leaves the browser. */
export function PasteScript() {
  const [text, setText] = useState("");
  const parts = parsePastedScript(text);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only load after hydration
    setText(readSaved());
  }, []);

  const save = (next: string) => {
    setText(next);
    try {
      localStorage.setItem(PASTED_SCRIPT_KEY, next);
    } catch {
      /* the script still works for this visit */
    }
  };

  return (
    <section className="set-group">
      <label htmlFor="pasted-script" className="set-label">
        Your script
      </label>
      <textarea
        id="pasted-script"
        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 font-mono text-sm leading-relaxed"
        rows={16}
        value={text}
        placeholder={PLACEHOLDER}
        onChange={(event) => save(event.target.value)}
      />
      <div className="set-row">
        <span className="set-label">
          {parts.length === 0 ? "Nothing to read yet" : `${parts.length} part${parts.length === 1 ? "" : "s"}`}
          <small>Space plays and pauses, arrow keys change speed, R records a take to your computer.</small>
        </span>
        <span className="set-actions">
          {text ? (
            <button type="button" className="btn-ghost" onClick={() => save("")}>
              Clear
            </button>
          ) : (
            <button type="button" className="btn-ghost" onClick={() => save(PLACEHOLDER)}>
              Try an example
            </button>
          )}
          {parts.length > 0 ? (
            <Link href="/teleprompter/run" className="btn-primary">
              Start teleprompter
            </Link>
          ) : (
            <button type="button" className="btn-primary" disabled>
              Start teleprompter
            </button>
          )}
        </span>
      </div>
    </section>
  );
}

/** Full-screen prompter for the pasted script. */
export function PastedPrompter() {
  const [sections, setSections] = useState<FilmSection[] | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only load after hydration
    setSections(parsePastedScript(readSaved()));
  }, []);

  if (sections === null) return null;
  if (sections.length === 0) {
    return (
      <main className="app-page">
        <p>
          No script yet. <Link href="/teleprompter">Paste one first</Link>.
        </p>
      </main>
    );
  }
  return (
    <FilmMode
      backHref="/teleprompter"
      backLabel="Back to your script"
      title="Teleprompter"
      sections={sections}
      initialIndex={0}
      initialMode="script"
    />
  );
}
