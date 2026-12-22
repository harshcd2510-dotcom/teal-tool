/**
 * The help layer's words, in one place (2026-10-08). Hover tips, menu hints, first-run tips and
 * the Help sheet all read from here, so a rename happens once. Every line says what a thing does,
 * in the creator's words, short enough to take in at a glance (`copy.test.ts` keeps it that way).
 */

export type StageId = "research" | "thumbnail" | "script" | "edit" | "kit";

/** One line per Video step: the stage tab hover tip and the Help sheet. */
export const STAGE_HELP: Record<StageId, { label: string; tip: string }> = {
  research: { label: "Research", tip: "What to know before you film: the angle, key points, facts and quotes, with sources." },
  thumbnail: { label: "Thumbnail", tip: "Title and thumbnail ideas, shown the way they’ll look on YouTube." },
  script: { label: "Script", tip: "Everything you’ll say, start to finish. It’s yours to edit." },
  edit: { label: "Edit", tip: "The plan for the cut: what’s on screen, beat by beat." },
  kit: { label: "Kit", tip: "Title, description and tags, ready to paste into YouTube Studio." },
};

export const STAGE_ORDER: StageId[] = ["research", "thumbnail", "script", "edit", "kit"];

/** Sidebar hover tips, keyed by nav id. */
export const NAV_HELP = {
  home: "Start a new Video from an idea.",
  teleprompter: "Paste any script and read it to camera.",
  work: "Every Video, Channel Doctor chat and tool run you’ve made.",
  analytics: "Channel Doctor, and what’s working on your channel.",
  identity: "Who you are and how you create. Every Video starts from it.",
  library: "Channels you learn from, and what’s breaking out for them.",
  tools: "One quick job, like ideas or a thumbnail, without a full Video.",
  settings: "Theme, defaults for new Videos, usage and your plan.",
  account: "Who’s signed in, and your channel.",
  help: "How it works, on one page. Press ? anywhere.",
} as const;

/** Composer controls (Home and Tools). */
export const COMPOSER_HELP = {
  plus: "Add files, a link, notes or channels. Memory, Identity and Best live here too.",
  length: "Auto picks a length from your idea. Choose one to set it yourself.",
  produce: "Builds one Video: Research, Thumbnail, Script, Edit and Kit.",
} as const;

/** The small second line under a + menu row. */
export const MENU_HINTS = {
  memory: "Lessons from your past Videos",
  identity: "Who you are and how you create",
  best: "The strongest result",
  channels: "Channels Teal reads",
} as const;

/** Identity's "Use for" switches. */
export const IDENTITY_PART_HELP = {
  creator: "Your face photos, for thumbnails.",
  channel: "Your topic, audience and promise.",
  thumb: "Your thumbnail style.",
  script: "How your scripts are written.",
  voice: "How you speak, from your captions.",
} as const;

/** Inside a Video. */
export const WORKSPACE_HELP = {
  teleprompter: "Reads your Script full screen while you film.",
  teleprompterWaiting: "Opens once your Script is ready.",
  askTeal: "Ask for a change to this step. Teal reads the whole Video first.",
} as const;

/** Home first run: the whole loop in three steps. */
export const HOW_IT_WORKS: Array<{ title: string; body: string }> = [
  { title: "Say the idea", body: "A sentence, your notes or a link." },
  { title: "Press Produce", body: "Teal builds Research, Thumbnail, Script, Edit and Kit." },
  { title: "Film and post", body: "Read the Teleprompter, then paste the Kit into YouTube." },
];

/** The first time a creator opens a Video. */
export const VIDEO_INTRO = {
  title: "Your Video has five steps",
  body: "Teal fills them in order. Open any step once it’s ready, ask Teal (bottom right) to change it, and film from the Teleprompter.",
} as const;

/** Library with no collection of its own yet. */
export const LIBRARY_START = {
  title: "New collection",
  body: "Name a niche. Teal watches its channels and flags breakouts.",
} as const;

/** The Help sheet: the loop, where things live, and the words the app uses. */
export const HELP_LEDE = "Give Teal an idea and press Produce. You get one Video, ready to film and post.";
export const HELP_AFTER = "Then read your Script off the Teleprompter and paste the Kit into YouTube Studio.";

export const HELP_PLACES: Array<{ label: string; body: string }> = [
  { label: "Home", body: NAV_HELP.home },
  { label: "My Work", body: NAV_HELP.work },
  { label: "Insights", body: NAV_HELP.analytics },
  { label: "Identity", body: NAV_HELP.identity },
  { label: "Library", body: NAV_HELP.library },
  { label: "Tools", body: NAV_HELP.tools },
];

export const HELP_WORDS: Array<{ label: string; body: string }> = [
  { label: "Ask Teal", body: "Inside a Video: ask for a change to the step you’re on." },
  { label: "Channel Doctor", body: "In Insights: talk through what’s working on your channel." },
  { label: "Avatar Teal", body: "In Identity: about ten quick questions that fill your cards." },
  { label: "Memory", body: "Lessons from your channel and past Videos. Turn it off for one Video in +." },
  { label: "Best", body: "A stronger run for one answer, paid in credits. Everything else uses your plan." },
  { label: "Breakout", body: "In Library: a video doing far better than its channel usually does." },
  { label: "Rescue", body: "New title and thumbnail ideas for an upload that’s falling behind." },
];
