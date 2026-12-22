function isYoutubeApiError(error: unknown): error is Error & { status: number } {
  return (
    error instanceof Error &&
    error.name === "YoutubeApiError" &&
    typeof (error as { status?: unknown }).status === "number"
  );
}

/** Log-safe error detail — never include OAuth/API response bodies. */
export function safeErrorDetail(error: unknown): string {
  if (isYoutubeApiError(error)) {
    return `${error.message} (status ${error.status})`;
  }
  if (error instanceof Error) return error.message;
  return "unknown error";
}
