"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createCollectionAction, type LibraryActionState } from "@/app/library/actions";
import { LIBRARY_START } from "@/lib/help/copy";

const OPEN_EVENT = "library:new-collection";

/** The page-header action; opens the New collection card in the grid. */
export function NewCollectionButton() {
  return (
    <button type="button" className="btn-primary" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
      <PlusIcon /> New collection
    </button>
  );
}

/** The last card in the Library grid: a dashed "+" that turns into the name field. */
export function NewCollectionCard() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<LibraryActionState | null, FormData>(createCollectionAction, null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOpen = () => {
      setOpen(true);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  if (!open) {
    return (
      <button
        type="button"
        className="lib-card lib-card-new"
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        <span className="lib-new-plus" aria-hidden="true">
          <PlusIcon />
        </span>
        <strong>{LIBRARY_START.title}</strong>
        <span>{LIBRARY_START.body}</span>
      </button>
    );
  }

  return (
    <form action={action} className="lib-card lib-card-new is-open">
      <label htmlFor="new-collection" className="lib-new-label">
        Name your collection
      </label>
      <input
        ref={inputRef}
        id="new-collection"
        name="name"
        required
        maxLength={60}
        placeholder="Chess, AI, cooking…"
        className="field w-full"
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      />
      {state?.error ? <p className="text-sm text-[var(--accent-red)]">{state.error}</p> : null}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? "Creating…" : "Create"}
        </button>
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
