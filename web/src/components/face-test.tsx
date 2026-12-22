"use client";

import { useActionState } from "react";
import { reviewMyFace, tryMyFace, type FaceActionState } from "@/app/identity/face-actions";
import type { FaceCardStatus } from "@/lib/identity/face";

const COPY: Record<FaceCardStatus, { title: string; body: string }> = {
  needs_photos: {
    title: "Face thumbnails",
    body: "Add all three photos, then try your face. Teal only puts you in thumbnails after you say it looks like you.",
  },
  needs_test: {
    title: "Try your face",
    body: "Teal makes three sample thumbnails from these photos. Say if it looks like you.",
  },
  needs_review: {
    title: "Does this look like you?",
    body: "Face thumbnails turn on only when you say yes. New photos need a new try.",
  },
  approved: {
    title: "Face thumbnails are on",
    body: "Thumbnails written for your face use these photos. Change a photo and you’ll try again.",
  },
};

export function FaceTest({
  status,
  samples,
  free,
  storageReady,
}: {
  status: FaceCardStatus;
  samples: string[];
  /** The next try is the free one for these photos. */
  free: boolean;
  storageReady: boolean;
}) {
  const [tryState, tryAction, trying] = useActionState<FaceActionState | null>(async () => tryMyFace(), null);
  const [reviewState, reviewAction, reviewing] = useActionState<FaceActionState | null, FormData>(
    async (_prev, formData) => reviewMyFace(formData),
    null,
  );
  const copy = COPY[status];
  const error = tryState?.error ?? reviewState?.error;
  const busy = trying || reviewing;

  return (
    <section className="id-face-test" aria-labelledby="face-test-title">
      <div className="id-face-test-head">
        <div>
          <h3 id="face-test-title">{copy.title}</h3>
          <p>{trying ? "Making three samples. This takes about a minute." : copy.body}</p>
        </div>
        {status !== "needs_photos" ? (
          <form action={tryAction}>
            <button className={status === "needs_test" ? "btn-primary" : "btn-secondary"} disabled={busy || !storageReady}>
              {trying ? "Making samples…" : status === "needs_test" ? "Try my face" : "Try again"}
              {!trying && !free ? <span className="id-face-test-cost">uses your plan</span> : null}
            </button>
          </form>
        ) : null}
      </div>

      {samples.length > 0 && status !== "needs_photos" ? (
        <div className="id-face-samples">
          {samples.map((url, index) => (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned R2 URL
            <img key={url} src={url} alt={`Face sample ${index + 1}`} />
          ))}
        </div>
      ) : null}

      {status === "needs_review" ? (
        <form action={reviewAction} className="id-face-review">
          <button name="verdict" value="yes" className="btn-primary" disabled={busy}>
            Looks like me
          </button>
          <button name="verdict" value="no" className="btn-secondary" disabled={busy}>
            Not me
          </button>
        </form>
      ) : null}
      {status === "approved" ? (
        <form action={reviewAction} className="id-face-review">
          <button name="verdict" value="no" className="btn-ghost" disabled={busy}>
            Turn off face thumbnails
          </button>
        </form>
      ) : null}
      {error ? <p role="alert" className="text-xs text-[var(--accent-red)]">{error}</p> : null}
    </section>
  );
}
