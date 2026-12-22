import type { ToolSlug } from "@/lib/tools";

const PATHS: Record<ToolSlug, string> = {
  ideas: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z",
  research: "M10.5 3.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20.5 20.5l-5-5M7.5 8.5h6M7.5 12.5h4",
  packaging: "M3 5h18v12H3zM3 13l5-4 4 3 3-2 6 4M8 21h8",
  script: "M5 4h10l4 4v12H5zM15 4v4h4M8 12h8M8 16h6",
  broll: "M4 6h12v12H4zM16 10l5-3v10l-5-3M7 3v3M11 3v3",
  metadata: "M4 6h16M4 12h10M4 18h7M17 15l2 2 3-4",
};

export const TOOL_TINT: Record<ToolSlug, string> = {
  ideas: "tint-yellow",
  research: "tint-lilac",
  packaging: "tint-peach",
  script: "tint-teal",
  broll: "tint-steel",
  metadata: "tint-green",
};

export function ToolIcon({ slug, size = 22 }: { slug: ToolSlug; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[slug]} />
    </svg>
  );
}
