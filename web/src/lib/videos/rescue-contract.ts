const RESCUE_PLAN = {
  packages: true,
  thumbnailSpecs: true,
  sections: false,
  broll: false,
} as const;

export function rescueGenerationPlan() {
  return RESCUE_PLAN;
}

export function rescueStudioUrl(youtubeVideoId: string) {
  return `https://studio.youtube.com/video/${encodeURIComponent(youtubeVideoId)}/edit`;
}
