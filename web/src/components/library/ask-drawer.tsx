"use client";

import { useActionState } from "react";
import { askLibraryAction, type LibraryAskState } from "@/app/library/actions";
import { ChatMarkdown } from "@/components/chat-markdown";

export function AskDrawer({
  collectionId,
  collectionName,
  onClose,
}: {
  collectionId: string;
  collectionName: string;
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState<LibraryAskState | null, FormData>(askLibraryAction, null);
  return (
    <aside className="library-drawer" aria-label={`Ask Teal about ${collectionName}`}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold">Ask Teal · {collectionName}</h2>
        <button type="button" onClick={onClose} className="text-[var(--text-muted)]">
          Close
        </button>
      </div>
      <form action={action} className="space-y-2">
        <input type="hidden" name="collectionId" value={collectionId} />
        <textarea name="query" rows={3} className="field w-full" placeholder="What's working here lately?" />
        <button className="btn-primary" disabled={pending}>
          {pending ? "Thinking…" : "Ask"}
        </button>
      </form>
      {state?.error ? <p className="mt-4 text-sm text-[var(--accent-red)]">{state.error}</p> : null}
      {state?.answer ? (
        <div className="mt-6 text-[15px] leading-relaxed">
          <ChatMarkdown text={state.answer} />
        </div>
      ) : null}
    </aside>
  );
}
