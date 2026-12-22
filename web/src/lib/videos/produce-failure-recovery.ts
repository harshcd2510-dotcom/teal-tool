export class ProduceFailedError extends Error {
  videoId: string;

  constructor(videoId: string, message: string) {
    super(message);
    this.name = "ProduceFailedError";
    this.videoId = videoId;
  }
}

export type ProduceFailureRecovery =
  | { keepProject: true; videoId: string; discardUploads: false }
  | { keepProject: false; discardUploads: true };

export function produceErrorVideoId(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const videoId = "videoId" in error ? (error as { videoId?: unknown }).videoId : null;
  return typeof videoId === "string" && videoId.trim() ? videoId : null;
}

/**
 * If a Video row already exists, keep it and its uploads. Only discard uploads
 * when Produce never created a project.
 */
export function recoverAfterProduceFailure(input: {
  videoId?: string | null;
  error?: unknown;
}): ProduceFailureRecovery {
  const videoId = (input.videoId && input.videoId.trim()) || produceErrorVideoId(input.error);
  if (videoId) {
    return { keepProject: true, videoId, discardUploads: false };
  }
  return { keepProject: false, discardUploads: true };
}
