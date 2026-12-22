"use client";

import { useActionState, useRef } from "react";
import { deleteIdentityRef, uploadIdentityRef } from "@/app/settings/actions";
import type { IdentityKind } from "@/lib/identity";

export function IdentitySlot({
  kind,
  label,
  hint,
  previewUrl,
  hasRef,
  storageReady,
}: {
  kind: IdentityKind;
  label: string;
  hint: string;
  previewUrl: string | null;
  hasRef: boolean;
  storageReady: boolean;
}) {
  const [uploadState, uploadAction, uploading] = useActionState(
    async (_prev: { error?: string } | null, formData: FormData) =>
      uploadIdentityRef(formData),
    null,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    async () => deleteIdentityRef(kind),
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const error = uploadState?.error ?? deleteState?.error;
  const busy = uploading || deleting;
  const disabled = !storageReady || busy;

  return (
    <article className="id-photo">
      <form action={uploadAction} ref={formRef}>
        <input type="hidden" name="kind" value={kind} />
        <label className={`id-photo-frame${previewUrl ? " has-image" : ""}`} aria-disabled={disabled}>
          {previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived R2 presign
            <img src={previewUrl} alt={`${label} reference`} />
          ) : (
            <span className="id-photo-empty">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="9" r="4" />
                <path d="M4 21a8 8 0 0 1 16 0" />
              </svg>
              {uploading ? "Uploading…" : hasRef ? "Uploaded" : "Add photo"}
            </span>
          )}
          {previewUrl ? (
            <span className="id-photo-replace">{uploading ? "Uploading…" : "Replace"}</span>
          ) : null}
          <input
            type="file"
            name="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            disabled={disabled}
            onChange={(e) => {
              if (e.currentTarget.files?.length) formRef.current?.requestSubmit();
            }}
          />
        </label>
      </form>
      <div className="id-photo-meta">
        <div>
          <p>{label}</p>
          <small>{hint}</small>
        </div>
        {hasRef ? (
          <form action={deleteAction}>
            <button className="btn-ghost" disabled={busy} aria-label={`Remove ${label} photo`}>
              {deleting ? "…" : "Remove"}
            </button>
          </form>
        ) : null}
      </div>
      {error ? <p role="alert" className="text-xs text-[var(--accent-red)]">{error}</p> : null}
    </article>
  );
}
