"use client";

import { useActionState, useRef, useState } from "react";
import { BEST_THUMB_CREDITS } from "@/lib/renderers/image-models";
import {
  generateBrollMoment,
  generatePackageThumb,
  removePackageThumb,
  uploadPackageThumb,
  type PackageThumbActionState,
} from "@/app/videos/actions";

export function PackageThumbUpload({
  videoId,
  packageId,
  hasFile,
  storageReady,
  generationEnabled,
  bestCreditsLeft,
  bestPrice = BEST_THUMB_CREDITS,
}: {
  videoId: string;
  packageId: string;
  hasFile: boolean;
  storageReady: boolean;
  generationEnabled: boolean;
  /** Credits left for Best; null hides the button. */
  bestCreditsLeft?: number | null;
  /** Credits one Best costs here (more when the face is in it). */
  bestPrice?: number;
}) {
  const [generateState, generateAction, generating] = useActionState(
    generatePackageThumb,
    null as PackageThumbActionState | null,
  );
  const [uploadState, uploadAction, uploading] = useActionState(
    uploadPackageThumb,
    null as PackageThumbActionState | null,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    removePackageThumb,
    null as PackageThumbActionState | null,
  );
  const error =
    generateState?.error ?? uploadState?.error ?? deleteState?.error;
  const busy = generating || uploading || deleting;

  const uploadRef = useRef<HTMLFormElement>(null);

  return (
    <div className="pkg-tools">
      <form action={generateAction}>
        <input type="hidden" name="videoId" value={videoId} />
        <input type="hidden" name="packageId" value={packageId} />
        <button name="tier" value="standard" className="pkg-tool" disabled={!generationEnabled || busy}>
          {generating ? "Generating…" : hasFile ? "Regenerate" : "Generate"}
        </button>
        {bestCreditsLeft != null ? (
          <button
            name="tier"
            value="best"
            className="pkg-tool"
            disabled={!generationEnabled || busy || bestCreditsLeft < bestPrice}
            title={bestCreditsLeft >= bestPrice ? "Uses premium credits" : "Not enough credits"}
          >
            Best · {bestPrice}
          </button>
        ) : null}
      </form>
      <form action={uploadAction} ref={uploadRef}>
        <input type="hidden" name="videoId" value={videoId} />
        <input type="hidden" name="packageId" value={packageId} />
        <label className="pkg-tool" aria-disabled={!storageReady || busy} style={{ cursor: !storageReady || busy ? "not-allowed" : "pointer", opacity: !storageReady || busy ? 0.5 : 1 }}>
          {uploading ? "Uploading…" : hasFile ? "Replace" : "Upload"}
          <input
            type="file"
            name="file"
            hidden
            aria-label="Choose thumbnail artwork"
            accept="image/jpeg,image/png,image/webp"
            disabled={!storageReady || busy}
            onChange={(e) => {
              if (e.currentTarget.files?.length) uploadRef.current?.requestSubmit();
            }}
          />
        </label>
      </form>
      {hasFile ? (
        <form action={deleteAction}>
          <input type="hidden" name="videoId" value={videoId} />
          <input type="hidden" name="packageId" value={packageId} />
          <button className="pkg-tool" disabled={busy} aria-label="Remove artwork">
            {deleting ? "…" : "Remove"}
          </button>
        </form>
      ) : null}
      {error ? <p role="alert" className="basis-full text-xs font-semibold text-[var(--accent-red)]">{error}</p> : null}
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setError(false);
          window.setTimeout(() => setCopied(false), 1600);
        } catch {
          setError(true);
        }
      }}
      className={`copy-btn${copied ? " is-copied" : ""}`}
      aria-label={label}
    >
      {error ? "Select to copy" : copied ? "✓ Copied" : "Copy"}
    </button>
  );
}

export function GenerateBrollButton({
  videoId,
  momentId,
}: {
  videoId: string;
  momentId: string;
}) {
  const [state, formAction, pending] = useActionState(
    generateBrollMoment,
    null,
  );
  return (
    <form action={formAction} className="shot-gen">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="momentId" value={momentId} />
      <button disabled={pending} className="btn-secondary">
        {pending ? "Generating…" : "Generate clip"}
      </button>
      {state?.error ? <p role="status">{state.error}</p> : null}
    </form>
  );
}

/** Generate (usage pool) and "Best · 4" (premium credits) — the price shows before you spend. */
export function ThumbGenerateButton({
  videoId,
  packageId,
  hasFile,
  enabled,
  bestCreditsLeft,
  bestPrice = BEST_THUMB_CREDITS,
}: {
  videoId: string;
  packageId: string;
  hasFile: boolean;
  enabled: boolean;
  /** Credits left for Best; null hides the button. */
  bestCreditsLeft?: number | null;
  /** Credits one Best costs here (more when the face is in it). */
  bestPrice?: number;
}) {
  const [state, action, pending] = useActionState(
    generatePackageThumb,
    null as PackageThumbActionState | null,
  );
  const [tier, setTier] = useState<"standard" | "best">("standard");
  const showBest = bestCreditsLeft != null;
  const canBest = showBest && bestCreditsLeft >= bestPrice;
  return (
    <form action={action} className="thumb-gen">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="packageId" value={packageId} />
      <div className="thumb-gen-row">
        <button
          name="tier"
          value="standard"
          onClick={() => setTier("standard")}
          className="thumb-tool"
          disabled={!enabled || pending}
          title={enabled ? undefined : "Image generation is off right now"}
        >
          {pending && tier === "standard" ? "Generating…" : hasFile ? "↻ Regenerate" : "Generate thumbnail"}
        </button>
        {showBest ? (
          <button
            name="tier"
            value="best"
            onClick={() => setTier("best")}
            className="thumb-tool"
            disabled={!enabled || pending || !canBest}
            title={canBest ? "Uses premium credits" : "Not enough credits"}
          >
            {pending && tier === "best" ? "Generating…" : `Best · ${bestPrice}`}
          </button>
        ) : null}
      </div>
      {state?.error ? <p role="alert" className="thumb-error">{state.error}</p> : null}
    </form>
  );
}
