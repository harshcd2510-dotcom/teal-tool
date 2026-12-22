export const ASK_TEAL_STAGE_LABEL: Record<string, string> = {
  thumbnail: "Thumbnail",
  script: "Script",
  research: "Research",
  edit: "Edit",
  kit: "Kit",
  rescue: "Rescue",
  workspace: "Video",
};

export function askTealLabel(tab = "workspace"): string {
  const key = tab.toLowerCase();
  const stage = ASK_TEAL_STAGE_LABEL[key] ?? "Video";
  return `Ask Teal · ${stage}`;
}

export function askTealPlaceholder(tab = "workspace"): string {
  const key = tab.toLowerCase();
  const stage = ASK_TEAL_STAGE_LABEL[key] ?? "this Video";
  return `Ask Teal about ${stage}…`;
}
