"use client";

import { useActionState, useState } from "react";
import { deleteAccountAction } from "@/app/settings/account-actions";
import { DELETE_CONFIRM_PHRASE as PHRASE, confirmMatches } from "@/lib/account/confirm";

/** Settings → Delete account. Collapsed by default; the button only works once the phrase is typed. */
export function DeleteAccountForm() {
  const [typed, setTyped] = useState("");
  const [state, formAction, pending] = useActionState(deleteAccountAction, null);
  const ready = confirmMatches(typed);

  return (
    <details className="id-more delete-account">
      <summary>Delete account</summary>
      <form action={formAction} className="delete-account-form">
        <p>
          This deletes your account, your channel data, Videos, chats, Library, Identity photos and files, and removes
          Teal&apos;s access to your Google account. It can&apos;t be undone.
        </p>
        <label>
          <span>
            Type <strong>{PHRASE}</strong> to confirm
          </span>
          <input
            name="confirm"
            className="field"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <button className="btn-danger" disabled={!ready || pending}>
          {pending ? "Deleting…" : "Delete account"}
        </button>
        {state?.error ? <p className="text-xs text-[var(--accent-red)]">{state.error}</p> : null}
      </form>
    </details>
  );
}
