import { CopyButton, ThumbGenerateButton } from "@/components/video-workspace-client";
import type { PackageThumbView } from "@/lib/videos/package-thumb-view";

/** One variation: thumbnail on top, title below — how it will read on YouTube. */
export function ThumbCard({
  videoId,
  packageId,
  label,
  title,
  textOnThumb,
  recommended,
  view,
  hasFile,
  portrait,
  generationEnabled,
  bestCreditsLeft,
  bestPrice,
  best,
}: {
  videoId: string;
  packageId: string;
  label: string;
  title: string;
  textOnThumb: string | null;
  recommended: boolean;
  view: PackageThumbView;
  hasFile: boolean;
  portrait?: boolean;
  generationEnabled: boolean;
  /** Credits left for "Best · 4"; null hides the button. */
  bestCreditsLeft?: number | null;
  /** Credits one Best costs here (more when the face is in it). */
  bestPrice?: number;
  /** The current image was made by the best model. */
  best?: boolean;
}) {
  const image = view.kind === "image" ? view.url : null;
  return (
    <li className="thumb-card">
      <div
        className={`thumb-frame${image ? "" : " is-empty"}`}
        style={{ aspectRatio: portrait ? "9 / 16" : "16 / 9", maxHeight: portrait ? 460 : undefined }}
      >
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt={`Thumbnail for ${title}`} />
        ) : (
          <span className="thumb-draft">{textOnThumb || "No thumbnail yet"}</span>
        )}
        {recommended ? <span className="thumb-pick">★ Top pick</span> : null}
        {image && best ? <span className="thumb-tier">Best</span> : null}
        <div className="thumb-overlay">
          <ThumbGenerateButton
            videoId={videoId}
            packageId={packageId}
            hasFile={hasFile}
            enabled={generationEnabled}
            bestCreditsLeft={bestCreditsLeft}
            bestPrice={bestPrice}
          />
        </div>
      </div>
      <h3 className="thumb-title">{title}</h3>
      <div className="thumb-foot">
        <span className="thumb-var">{label}</span>
        <div className="thumb-actions">
          <CopyButton text={title} label="Copy title" />
          {hasFile ? (
            <a className="copy-btn" href={`/api/videos/${videoId}/thumb/${packageId}`} download>
              Download
            </a>
          ) : null}
        </div>
      </div>
    </li>
  );
}
