import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { FilmMode } from "@/components/film-mode";
import { filmModeInitialView } from "@/lib/settings/production";
import { getProductionSettings } from "@/lib/settings/creator-settings";
import { parseSectionIndex } from "@/lib/videos/format";
import { isRescueWorkspace, loadVideoWorkspace } from "@/lib/videos/workspace";

export default async function FilmPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ i?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) notFound();
  const { id } = await params;
  const query = await searchParams;
  const data = await loadVideoWorkspace(session.user.id, id);
  if (!data || isRescueWorkspace(data)) notFound();
  if (data.sections.length === 0) notFound();
  const byIdx = data.sections.findIndex((section) => section.idx === Number(query.i ?? 0));
  const initialIndex = byIdx >= 0 ? byIdx : parseSectionIndex(query.i, data.sections.length);

  return (
    <FilmMode
      backHref={`/videos/${id}?tab=script`}
      title={data.chosen?.title ?? data.video.topicInput}
      sections={data.sections.map((section) => ({
        id: section.id,
        idx: section.idx,
        startLabel: section.startLabel,
        estS: section.estS,
        title: section.title,
        talkingPoints: section.talkingPoints,
        fullScript: section.fullScript,
        visualCue: section.visualCue,
        locked: section.locked,
      }))}
      initialIndex={initialIndex}
      initialMode={filmModeInitialView((await getProductionSettings(data.video.userId)).filmCopyMode)}
    />
  );
}
