"use client";

import { useActionState } from "react";
import {
  checkForReachFiles,
  type ReachCheckState,
} from "@/app/analytics/actions";

export function CheckReachFiles() {
  const [state, formAction, pending] = useActionState(
    checkForReachFiles,
    null as ReachCheckState,
  );

  return (
    <form action={formAction} className="grid gap-2">
      <p>
        YouTube sends impressions and click-through in a daily file. The first one usually lands about 48 hours after
        you connect.
      </p>
      <button type="submit" disabled={pending} className="btn-secondary btn-sm justify-self-start">
        {pending ? "Checking…" : "Check now"}
      </button>
      {state?.message ? (
        <p
          role="status"
          className={`mt-2 text-sm ${state.ok ? "text-[var(--text-secondary)]" : "text-[var(--accent-red)]"}`}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
