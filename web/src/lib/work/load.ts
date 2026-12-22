import "server-only";
import { listDoctorThreads } from "@/lib/channel-doctor/store";
import { listToolSessions } from "@/lib/tool-sessions/store";
import { listUserVideos } from "@/lib/videos/list";
import { libraryStatusForVideo } from "@/lib/videos/produce-progress";
import { buildWorkFeed, type WorkItem } from "./feed";

/** One list of everything a creator made or talked through. */
export async function loadMyWork(userId: string): Promise<WorkItem[]> {
  const [videos, chats, sessions] = await Promise.all([
    listUserVideos(userId),
    listDoctorThreads({ userId, limit: 200 }),
    listToolSessions({ userId, limit: 200 }),
  ]);
  return buildWorkFeed({
    videos: videos.map((video) => ({
      id: video.id,
      title: video.chosenTitle ?? video.topicInput,
      status: libraryStatusForVideo(video),
      updatedAt: video.updatedAt,
      thumbUrl:
        video.thumbnailUrl ??
        (video.youtubeVideoId
          ? `https://i.ytimg.com/vi/${encodeURIComponent(video.youtubeVideoId)}/mqdefault.jpg`
          : null),
    })),
    chats,
    sessions,
  });
}
