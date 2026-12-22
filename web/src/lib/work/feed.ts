import type { ToolSlug } from "../tools.ts";

/** My Work filter chips, in display order. */
export const WORK_FILTERS = [
  { id: "videos", label: "Videos" },
  { id: "doctor", label: "Channel Doctor" },
  { id: "script", label: "Scripts" },
  { id: "thumbnails", label: "Thumbnails" },
  { id: "research", label: "Research" },
  { id: "broll", label: "B-roll" },
  { id: "metadata", label: "Metadata" },
] as const;

export type WorkFilter = (typeof WORK_FILTERS)[number]["id"];

const TOOL_FILTER: Record<ToolSlug, WorkFilter> = {
  script: "script",
  packaging: "thumbnails",
  ideas: "research",
  research: "research",
  broll: "broll",
  metadata: "metadata",
};

export type WorkItem = {
  key: string;
  kind: "video" | "doctor" | "tool";
  filter: WorkFilter;
  tool?: ToolSlug;
  title: string;
  /** One quiet line: status, last reply, or run count. */
  detail: string;
  href: string;
  updatedAt: string;
  thumbUrl?: string | null;
};

export type WorkSources = {
  videos: {
    id: string;
    title: string;
    status: string;
    updatedAt: Date;
    thumbUrl?: string | null;
  }[];
  chats: { id: string; title: string; preview: string; updatedAt: Date }[];
  sessions: { id: string; tool: ToolSlug; title: string; preview: string; runCount: number; updatedAt: Date }[];
};

/** Everything the creator made or talked through, newest activity first. */
export function buildWorkFeed(sources: WorkSources): WorkItem[] {
  const items: WorkItem[] = [
    ...sources.videos.map((video) => ({
      key: `video:${video.id}`,
      kind: "video" as const,
      filter: "videos" as const,
      title: video.title,
      detail: video.status,
      href: `/videos/${video.id}`,
      updatedAt: video.updatedAt.toISOString(),
      thumbUrl: video.thumbUrl ?? null,
    })),
    ...sources.chats.map((chat) => ({
      key: `doctor:${chat.id}`,
      kind: "doctor" as const,
      filter: "doctor" as const,
      title: chat.title,
      detail: chat.preview,
      href: `/analytics?chat=${encodeURIComponent(chat.id)}&view=full#channel-doctor`,
      updatedAt: chat.updatedAt.toISOString(),
    })),
    ...sources.sessions.map((session) => ({
      key: `tool:${session.id}`,
      kind: "tool" as const,
      filter: TOOL_FILTER[session.tool],
      tool: session.tool,
      title: session.title,
      detail: session.runCount > 1 ? `${session.runCount} runs` : "",
      href: `/tools/${session.tool}?session=${encodeURIComponent(session.id)}`,
      updatedAt: session.updatedAt.toISOString(),
    })),
  ];
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function parseWorkFilter(value: unknown): WorkFilter | null {
  return WORK_FILTERS.some((filter) => filter.id === value) ? (value as WorkFilter) : null;
}

export function filterWork(items: WorkItem[], input: { filter: WorkFilter | null; query: string }): WorkItem[] {
  const needle = input.query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!input.filter || item.filter === input.filter) &&
      (!needle || `${item.title} ${item.detail}`.toLowerCase().includes(needle)),
  );
}

/** Chips that have something behind them (plus the active one), with counts. */
export function workFilterCounts(
  items: WorkItem[],
  active: WorkFilter | null = null,
): { id: WorkFilter; label: string; count: number }[] {
  return WORK_FILTERS.map((filter) => ({
    ...filter,
    count: items.filter((item) => item.filter === filter.id).length,
  })).filter((filter) => filter.count > 0 || filter.id === active);
}
