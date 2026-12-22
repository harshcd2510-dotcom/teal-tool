/**
 * In-browser camera + mic capture for Film Mode.
 *
 * The creator records takes while the prompter scrolls. Takes stay in the
 * browser until the creator saves them to their computer; nothing is uploaded.
 * The preview stream carries the mic too, so a take records from it directly.
 *
 * While the flag is false, start helpers throw and never call getUserMedia.
 */

export const IN_BROWSER_CAPTURE_ENABLED: boolean = true;

const FILM_VIDEO: MediaTrackConstraints = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
};

const FILM_AUDIO: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
};

export const FILM_PREVIEW_CONSTRAINTS: MediaStreamConstraints = {
  video: FILM_VIDEO,
  audio: FILM_AUDIO,
};

export const FILM_RECORD_CONSTRAINTS: MediaStreamConstraints = FILM_PREVIEW_CONSTRAINTS;

/** Constraints for a chosen camera and mic; an empty id means the browser default. */
export function filmConstraints(cameraId?: string, micId?: string): MediaStreamConstraints {
  return {
    video: cameraId ? { ...FILM_VIDEO, deviceId: { exact: cameraId } } : FILM_VIDEO,
    audio: micId ? { ...FILM_AUDIO, deviceId: { exact: micId } } : FILM_AUDIO,
  };
}

/** MP4 first (opens everywhere, editors included), then WebM. */
export const RECORDER_MIME_CANDIDATES = [
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4;codecs=avc1,opus",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
] as const;

export function pickMimeType(isTypeSupported: (type: string) => boolean): string {
  return RECORDER_MIME_CANDIDATES.find((type) => isTypeSupported(type)) ?? "";
}

export function takeExtension(mimeType: string): "mp4" | "webm" {
  return mimeType.startsWith("video/mp4") ? "mp4" : "webm";
}

/** "My video: part 2!" take 3 → "my-video-part-2-take-3.mp4" */
export function takeFileName(title: string, take: number, mimeType: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `${slug || "teal-take"}-take-${take}.${takeExtension(mimeType)}`;
}

/** What to tell the creator when the browser refuses the camera or mic. */
export function captureErrorMessage(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera or mic is blocked. Allow both in your browser's address bar, then try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera or mic found. Plug one in and try again.";
    case "NotReadableError":
    case "AbortError":
      return "Your camera is busy in another app. Close it there and try again.";
    default:
      return "The camera didn't start. Try again, or pick another camera.";
  }
}

export type FilmCaptureAction = "preview" | "record";

export type FilmCapturePreview = {
  stream: MediaStream;
  previewEl: HTMLVideoElement;
};

export type FilmCaptureRecording = {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
};

export type StartPreviewOptions = {
  constraints?: MediaStreamConstraints;
  signal?: AbortSignal;
};

export class FilmCaptureDisabledError extends Error {
  readonly action: FilmCaptureAction;

  constructor(action: FilmCaptureAction) {
    super(`In-browser ${action} is not enabled.`);
    this.name = "FilmCaptureDisabledError";
    this.action = action;
  }
}

export function isInBrowserCaptureEnabled(): boolean {
  return IN_BROWSER_CAPTURE_ENABLED;
}

export function stopCaptureTracks(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((track) => {
    track.stop();
  });
}

function assertEnabled(action: FilmCaptureAction) {
  if (!IN_BROWSER_CAPTURE_ENABLED) {
    throw new FilmCaptureDisabledError(action);
  }
}

function abortedError() {
  return new DOMException("The operation was aborted.", "AbortError");
}

function detachPreview(previewEl: HTMLVideoElement | null | undefined, stream?: MediaStream | null) {
  if (!previewEl) return;
  if (stream && previewEl.srcObject !== stream) return;
  previewEl.srcObject = null;
}

function pickRecorderMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  return pickMimeType((type) => MediaRecorder.isTypeSupported(type));
}

export async function startPreview(
  previewEl: HTMLVideoElement,
  options?: StartPreviewOptions,
): Promise<FilmCapturePreview> {
  assertEnabled("preview");
  if (options?.signal?.aborted) throw abortedError();
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera is not available in this browser.");
  }

  const stream = await navigator.mediaDevices.getUserMedia(
    options?.constraints ?? FILM_PREVIEW_CONSTRAINTS,
  );

  if (options?.signal?.aborted) {
    stopCaptureTracks(stream);
    throw abortedError();
  }

  try {
    previewEl.srcObject = stream;
    previewEl.muted = true;
    previewEl.playsInline = true;
    await previewEl.play();
    if (options?.signal?.aborted) {
      stopCaptureTracks(stream);
      detachPreview(previewEl, stream);
      throw abortedError();
    }
  } catch (error) {
    stopCaptureTracks(stream);
    detachPreview(previewEl, stream);
    throw error;
  }

  return { stream, previewEl };
}

export function stopPreview(preview: FilmCapturePreview | null | undefined) {
  if (!preview) return;
  stopCaptureTracks(preview.stream);
  detachPreview(preview.previewEl, preview.stream);
}

export async function startRecording(stream: MediaStream): Promise<FilmCaptureRecording> {
  assertEnabled("record");
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder is not available in this browser.");
  }
  if (stream.getTracks().length === 0) {
    throw new Error("Capture stream has no tracks.");
  }

  const chunks: Blob[] = [];
  const mimeType = pickRecorderMimeType();
  const options: MediaRecorderOptions = { videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 160_000 };
  const recorder = new MediaRecorder(stream, mimeType ? { ...options, mimeType } : options);
  recorder.addEventListener("dataavailable", (event: BlobEvent) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  // Flush every second so a long take never sits in one huge buffer.
  recorder.start(1000);
  return { stream, recorder, chunks };
}

export function stopRecording(recording: FilmCaptureRecording | null | undefined): Promise<Blob> {
  if (!recording) {
    return Promise.resolve(new Blob());
  }

  const { recorder, chunks } = recording;
  if (recorder.state === "inactive") {
    return Promise.resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" }));
  }

  return new Promise((resolve, reject) => {
    recorder.addEventListener("error", () => reject(new Error("Recording failed.")), { once: true });
    recorder.addEventListener(
      "stop",
      () => resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" })),
      { once: true },
    );
    recorder.stop();
  });
}

export class FilmCaptureSession {
  private disposed = false;
  private abort = new AbortController();
  private preview: FilmCapturePreview | null = null;
  private recording: FilmCaptureRecording | null = null;

  get enabled() {
    return IN_BROWSER_CAPTURE_ENABLED;
  }

  async startPreview(previewEl: HTMLVideoElement, options?: Omit<StartPreviewOptions, "signal">) {
    assertEnabled("preview");
    if (this.disposed) throw abortedError();
    const preview = await startPreview(previewEl, { ...options, signal: this.abort.signal });
    if (this.disposed) {
      stopPreview(preview);
      throw abortedError();
    }
    this.preview = preview;
    return preview;
  }

  stopPreview() {
    stopPreview(this.preview);
    this.preview = null;
  }

  async startRecording() {
    assertEnabled("record");
    if (this.disposed) throw abortedError();
    if (!this.preview) {
      throw new Error("Start camera preview before recording a take.");
    }
    const recording = await startRecording(this.preview.stream);
    if (this.disposed) {
      if (recording.recorder.state !== "inactive") recording.recorder.stop();
      throw abortedError();
    }
    this.recording = recording;
    return recording;
  }

  async stopRecording() {
    const blob = await stopRecording(this.recording);
    this.recording = null;
    return blob;
  }

  /** Cancel in-flight preview/record and stop every media track. Safe when disabled. */
  dispose() {
    this.disposed = true;
    this.abort.abort();
    const recorder = this.recording?.recorder;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // already stopped
      }
    }
    this.recording = null;
    this.stopPreview();
  }
}
