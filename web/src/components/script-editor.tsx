"use client";
import { useActionState, useState } from "react";
import {
  saveScriptSection,
  type ScriptSaveState,
} from "@/app/videos/script-actions";
export function ScriptEditor({
  videoId,
  sectionId,
  text,
  field,
  locked,
}: {
  videoId: string;
  sectionId: string;
  text: string;
  field: "fullScript" | "talkingPoints";
  locked: boolean;
}) {
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState(text),
    [original, setOriginal] = useState(text);
  const [state, action, pending] = useActionState(
    async (previous: ScriptSaveState | null, data: FormData) => {
      const result = await saveScriptSection(previous, data);
      if (result.ok) setEditing(false);
      return result;
    },
    null,
  );
  const startEdit = () => {
    setDraft(text);
    setOriginal(text);
    setEditing(true);
  };
  if (!editing)
    return (
      <div className="relative">
        {locked ? (
          <div className="script-copy">
            <ReadableCopy text={text} points={field === "talkingPoints"} />
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            className="script-copy is-editable"
            title="Click to edit"
            onClick={startEdit}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                startEdit();
              }
            }}
          >
            <ReadableCopy text={text} points={field === "talkingPoints"} />
          </div>
        )}
        {state?.ok && (
          <span role="status" className="saved-flag">
            Saved
          </span>
        )}
      </div>
    );
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <input type="hidden" name="field" value={field} />
      <input type="hidden" name="original" value={original} />
      <textarea
        name="text"
        aria-label="Spoken content"
        autoFocus
        className="field script-copy"
        rows={Math.max(6, Math.min(20, Math.ceil(draft.length / 65)))}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        required
        maxLength={50000}
      />
      <label className="flex gap-2 text-xs text-[var(--text-secondary)]">
        <input type="checkbox" name="syncTiming" />
        Update Edit timings and Kit chapters too
      </label>
      <div className="flex gap-3">
        <button className="btn-primary" disabled={pending || !draft.trim()}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() => setEditing(false)}
        >
          Cancel
        </button>
      </div>
      {state?.error && (
        <p role="alert" className="text-sm text-[var(--accent-red)]">
          {state.error}
        </p>
      )}
    </form>
  );
}

/** Script as paragraphs, talking points as a list — never one wall of text. */
function ReadableCopy({ text, points }: { text: string; points: boolean }) {
  const blocks = text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (points) {
    const items = text
      .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9“"])/)
      .map((line) => line.replace(/^[-•*]\s*/, "").trim())
      .filter(Boolean);
    return (
      <ul className="script-points">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    );
  }
  return (
    <>
      {blocks.map((block, index) => (
        <p key={index}>{block}</p>
      ))}
    </>
  );
}
