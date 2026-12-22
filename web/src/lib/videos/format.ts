export const WORKSPACE_TABS = [
  "research",
  "thumbnail",
  "script",
  "edit",
  "kit",
  "results",
] as const;

export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

export type FilmView = "talking" | "script";

export type VideoKind = "next" | "rescue" | "partial_tool";
export type VideoStatus = "producing" | "cut_ready" | "filming" | "published" | "learning";

const TAB_ALIASES: Record<string, WorkspaceTab> = {
  cut: "research",
  package: "thumbnail",
  film: "script",
  visuals: "edit",
  publish: "kit",
  research: "research",
  thumbnail: "thumbnail",
  script: "script",
  edit: "edit",
  kit: "kit",
  results: "results",
};

export function parseWorkspaceTab(value: string | undefined): WorkspaceTab {
  if (!value) return "research";
  return TAB_ALIASES[value] ?? "research";
}

export function parseFilmView(value: string | undefined): FilmView {
  return value === "talking" ? "talking" : "script";
}

export function parseSectionIndex(value: string | undefined, length: number) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), Math.max(length - 1, 0));
}

export function statusCopy(status: VideoStatus) {
  switch (status) {
    case "producing":
      return "Building…";
    case "cut_ready":
      return "Ready to film";
    case "filming":
      return "Filming";
    case "published":
      return "Published · waiting for results";
    case "learning":
      return "Published · learning";
  }
}

export function statusCopyForVideo(kind: VideoKind, status: VideoStatus) {
  if (kind === "rescue") {
    switch (status) {
      case "cut_ready":
      case "filming":
        return "Packaging ready";
      case "published":
        return "Published · waiting for results";
      case "learning":
        return "Published · learning";
    }
  }

  if (status === "producing") return "Building…";
  if (status === "cut_ready") return "Ready to film";
  return statusCopy(status);
}

export function statusLabelForVideo(kind: VideoKind, status: VideoStatus) {
  if (kind === "rescue") {
    if (status === "cut_ready" || status === "filming") return "Rescue package";
    if (status === "published") return "Rescue published";
    return "Rescue learning";
  }

  switch (status) {
    case "producing":
      return "Building";
    case "cut_ready":
      return "Cut ready";
    case "filming":
      return "Filming";
    case "published":
      return "Published";
    case "learning":
      return "Learning";
  }
}

export function formatEst(estS: number) {
  const minutes = Math.floor(estS / 60);
  const seconds = estS % 60;
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatClock(totalS: number) {
  const minutes = Math.floor(totalS / 60);
  const seconds = totalS % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
