import type { ReactNode } from "react";
import { choosePackage } from "@/app/videos/actions";
import { PackageThumbUpload } from "@/components/video-workspace-client";
import type { PackageThumbView } from "@/lib/videos/package-thumb-view";
import { trimWhy } from "@/lib/videos/package-why";

export function PackageCard({
  videoId,
  packageId,
  slot,
  job,
  title,
  why,
  recommended,
  chosen,
  view,
  hasFile,
  portrait,
  storageReady,
  generationEnabled,
  bestCreditsLeft,
  bestPrice,
  extra,
}: {
  videoId: string;
  packageId: string;
  slot: string;
  job?: string | null;
  title: string;
  why?: string | null;
  recommended?: boolean;
  chosen: boolean;
  view: PackageThumbView;
  hasFile: boolean;
  portrait?: boolean;
  storageReady: boolean;
  generationEnabled: boolean;
  /** Credits left for "Best · 4"; null hides the button. */
  bestCreditsLeft?: number | null;
  /** Credits one Best costs here (more when the face is in it). */
  bestPrice?: number;
  extra?: ReactNode;
}) {
  const reason = trimWhy(why);
  return (
    <li className={`pkg-card${chosen ? " is-chosen" : ""}`}>
      <div
        className={`pkg-thumb${view.kind === "image" ? "" : " is-empty"}`}
        style={{
          aspectRatio: portrait ? "9 / 16" : "16 / 9",
          maxHeight: portrait ? 420 : undefined,
        }}
      >
        {view.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={view.url} alt={`Thumbnail for ${title}`} />
        ) : null}
        <div className={view.kind === "image" ? undefined : "pkg-empty"}>
          {view.kind === "image" ? null : (
            <span>
              {view.label === "Preview unavailable"
                ? "Preview unavailable"
                : "No artwork yet"}
            </span>
          )}
          <PackageThumbUpload
            videoId={videoId}
            packageId={packageId}
            hasFile={hasFile}
            storageReady={storageReady}
            generationEnabled={generationEnabled}
            bestCreditsLeft={bestCreditsLeft}
            bestPrice={bestPrice}
          />
        </div>
      </div>

      <div className="pkg-head">
        <span className="pkg-slot">
          {slot.toUpperCase()}
          {job ? ` · ${job}` : ""}
        </span>
        {recommended ? <span className="pkg-rec">★ Top pick</span> : null}
      </div>
      <h3 className="pkg-title">{title}</h3>
      {extra}
      {reason ? (
        <details className="pkg-why">
          <summary>Why this works</summary>
          <p>{reason}</p>
        </details>
      ) : null}

      <div className="pkg-foot">
        {chosen ? (
          <p className="pkg-selected">✓ Selected</p>
        ) : (
          <form action={choosePackage}>
            <input type="hidden" name="videoId" value={videoId} />
            <input type="hidden" name="packageId" value={packageId} />
            <button className="btn-secondary">Use this package</button>
          </form>
        )}
      </div>
    </li>
  );
}
