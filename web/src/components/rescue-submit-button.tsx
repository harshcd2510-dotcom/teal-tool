"use client";

import { useFormStatus } from "react-dom";

export function RescueSubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-xl bg-[var(--action)] hover:bg-[var(--action-hover)] px-4 py-2 text-xs font-bold text-[var(--action-ink)] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
    >
      {pending ? (
        <>
          <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
          <span>Producing Rescue Packaging…</span>
        </>
      ) : (
        <span>Produce Rescue Packaging</span>
      )}
    </button>
  );
}
