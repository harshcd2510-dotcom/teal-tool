"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  captureErrorMessage,
  filmConstraints,
  FilmCaptureSession,
  takeFileName,
} from "@/lib/videos/film-capture";

export type FilmTake = {
  id: string;
  n: number;
  url: string;
  blob: Blob;
  mimeType: string;
  durationS: number;
  saved: boolean;
  /** Prompter scroll position when the take started, for Retake. */
  startScroll: number;
};

export type CamStatus = "off" | "starting" | "on" | "error";
export type RecStatus = "idle" | "countdown" | "recording";
export type CaptureDevice = { id: string; label: string };

const COUNTDOWN_S = 3;

/**
 * Camera, mic and takes for Film Mode. The prompter tells the hook where the
 * script is (`getScroll`) and hears when a take starts and stops, so reading
 * and recording begin together.
 */
export function useFilmRecorder({
  title,
  getScroll,
  onTakeStart,
  onTakeStop,
}: {
  title: string;
  getScroll: () => number;
  onTakeStart: () => void;
  onTakeStop: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const meterRef = useRef<HTMLSpanElement>(null);
  const sessionRef = useRef<FilmCaptureSession | null>(null);
  const takeStart = useRef({ at: 0, scroll: 0 });
  const takesRef = useRef<FilmTake[]>([]);

  const [wanted, setWanted] = useState(false);
  const [cameraId, setCameraId] = useState("");
  const [micId, setMicId] = useState("");
  const [liveKey, setLiveKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cameras, setCameras] = useState<CaptureDevice[]>([]);
  const [mics, setMics] = useState<CaptureDevice[]>([]);

  const [rec, setRec] = useState<RecStatus>("idle");
  const [countdown, setCountdown] = useState(COUNTDOWN_S);
  const [recElapsed, setRecElapsed] = useState(0);
  const [takes, setTakes] = useState<FilmTake[]>([]);
  const [reviewId, setReviewId] = useState<string | null>(null);

  const key = `${cameraId}|${micId}|${attempt}`;
  const cam: CamStatus = !wanted
    ? "off"
    : liveKey === key
      ? "on"
      : failure?.key === key
        ? "error"
        : "starting";

  useEffect(() => {
    takesRef.current = takes;
  }, [takes]);

  // Start (or restart) the camera whenever it is wanted or the devices change.
  useEffect(() => {
    if (!wanted) return;
    const node = videoRef.current;
    if (!node) return;
    const session = new FilmCaptureSession();
    sessionRef.current = session;
    let stopMeter = () => {};
    let alive = true;

    session
      .startPreview(node, { constraints: filmConstraints(cameraId, micId) })
      .then(async (preview) => {
        if (!alive) return;
        setLiveKey(key);
        stopMeter = startMeter(preview.stream, meterRef);
        const devices = await listDevices();
        if (!alive) return;
        setCameras(devices.cameras);
        setMics(devices.mics);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setFailure({ key, message: captureErrorMessage(error) });
      });

    return () => {
      alive = false;
      stopMeter();
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [wanted, cameraId, micId, key]);

  // 3 · 2 · 1, then record and roll the prompter together.
  useEffect(() => {
    if (rec !== "countdown") return;
    if (countdown > 0) {
      const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
      return () => window.clearTimeout(timer);
    }
    const session = sessionRef.current;
    if (!session) {
      setRec("idle");
      return;
    }
    let alive = true;
    void session
      .startRecording()
      .then(() => {
        if (!alive) return;
        takeStart.current.at = performance.now();
        setRecElapsed(0);
        setRec("recording");
        onTakeStart();
      })
      .catch(() => {
        if (alive) setRec("idle");
      });
    return () => {
      alive = false;
    };
  }, [rec, countdown, onTakeStart]);

  useEffect(() => {
    if (rec !== "recording") return;
    const timer = window.setInterval(() => {
      setRecElapsed(Math.floor((performance.now() - takeStart.current.at) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [rec]);

  // Unsaved takes or a running take: ask before leaving the page.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (rec === "recording" || takesRef.current.some((take) => !take.saved)) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [rec]);

  // Free every take's memory when Film Mode closes.
  useEffect(
    () => () => {
      for (const take of takesRef.current) URL.revokeObjectURL(take.url);
    },
    [],
  );

  const openCamera = useCallback(() => setWanted(true), []);
  const retryCamera = useCallback(() => setAttempt((value) => value + 1), []);
  const closeCamera = useCallback(() => {
    if (rec !== "idle") return;
    setWanted(false);
    setLiveKey(null);
    setFailure(null);
  }, [rec]);

  const startTake = useCallback(() => {
    if (cam !== "on" || rec !== "idle") return;
    setReviewId(null);
    takeStart.current.scroll = getScroll();
    setCountdown(COUNTDOWN_S);
    setRec("countdown");
  }, [cam, rec, getScroll]);

  const stopTake = useCallback(async () => {
    if (rec === "countdown") {
      setRec("idle");
      return;
    }
    if (rec !== "recording") return;
    const session = sessionRef.current;
    setRec("idle");
    onTakeStop();
    if (!session) return;
    const durationS = Math.max(1, Math.floor((performance.now() - takeStart.current.at) / 1000));
    const blob = await session.stopRecording();
    if (blob.size === 0) return;
    const n = (takesRef.current.at(-1)?.n ?? 0) + 1;
    const take: FilmTake = {
      id: `take-${Date.now()}`,
      n,
      url: URL.createObjectURL(blob),
      blob,
      mimeType: blob.type || "video/webm",
      durationS,
      saved: false,
      startScroll: takeStart.current.scroll,
    };
    setTakes((list) => [...list, take]);
    setReviewId(take.id);
  }, [rec, onTakeStop]);

  const saveTake = useCallback(
    (id: string) => {
      const take = takesRef.current.find((item) => item.id === id);
      if (!take) return;
      const link = document.createElement("a");
      link.href = take.url;
      link.download = takeFileName(title, take.n, take.mimeType);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTakes((list) => list.map((item) => (item.id === id ? { ...item, saved: true } : item)));
    },
    [title],
  );

  const discardTake = useCallback((id: string) => {
    const take = takesRef.current.find((item) => item.id === id);
    if (take) URL.revokeObjectURL(take.url);
    setTakes((list) => list.filter((item) => item.id !== id));
    setReviewId((current) => (current === id ? null : current));
  }, []);

  return {
    videoRef,
    meterRef,
    cam,
    camError: cam === "error" ? (failure?.message ?? null) : null,
    cameras,
    mics,
    cameraId,
    micId,
    setCameraId,
    setMicId,
    openCamera,
    closeCamera,
    retryCamera,
    rec,
    countdown,
    recElapsed,
    startTake,
    stopTake,
    takes,
    review: takes.find((take) => take.id === reviewId) ?? null,
    openReview: setReviewId,
    closeReview: () => setReviewId(null),
    saveTake,
    discardTake,
  };
}

export type FilmRecorder = Omit<ReturnType<typeof useFilmRecorder>, "videoRef" | "meterRef">;

async function listDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const pick = (kind: MediaDeviceKind, fallback: string) =>
      all
        .filter((device) => device.kind === kind && device.deviceId)
        .map((device, index) => ({ id: device.deviceId, label: device.label || `${fallback} ${index + 1}` }));
    return { cameras: pick("videoinput", "Camera"), mics: pick("audioinput", "Microphone") };
  } catch {
    return { cameras: [], mics: [] };
  }
}

/** Drive a level bar straight from the mic, without re-rendering React. */
function startMeter(stream: MediaStream, meterRef: React.RefObject<HTMLSpanElement | null>) {
  if (stream.getAudioTracks().length === 0 || typeof AudioContext === "undefined") return () => {};
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const data = new Uint8Array(analyser.fftSize);
  let raf = 0;
  const tick = () => {
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
    const level = Math.min(1, (peak / 128) * 1.6);
    if (meterRef.current) meterRef.current.style.transform = `scaleX(${level.toFixed(3)})`;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    void context.close();
  };
}
