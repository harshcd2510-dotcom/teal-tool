"use client";

import { useEffect, useRef, useState } from "react";
import { formatClock } from "@/lib/videos/format";
import type { FilmRecorder, FilmTake } from "./use-film-recorder";
import styles from "./film-recorder.module.css";

type CamPosition = "top" | "corner";
const POSITION_KEY = "teal-film-cam-position";

function formatSize(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

const CameraIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 10l5-3v10l-5-3" />
    <rect x="3" y="6" width="12" height="12" rx="3" />
  </svg>
);

/** Prompter bar: Film (camera on/off) and the record / stop button. */
export function RecordControls({ recorder }: { recorder: FilmRecorder }) {
  const { cam, rec } = recorder;
  const live = rec !== "idle";

  return (
    <div className={styles.controls}>
      <button
        type="button"
        className={styles.camToggle}
        aria-pressed={cam !== "off"}
        onClick={cam === "off" ? recorder.openCamera : recorder.closeCamera}
        disabled={live}
        title={cam === "off" ? "Turn on camera to record (R)" : "Turn off camera"}
      >
        <CameraIcon />
        <span>{cam === "off" ? "Film" : "Camera on"}</span>
      </button>
      {cam === "on" ? (
        <button
          type="button"
          className={`${styles.rec}${rec === "recording" ? ` ${styles.recLive}` : ""}`}
          onClick={live ? () => void recorder.stopTake() : recorder.startTake}
          aria-label={live ? "Stop recording" : "Record a take"}
          title={live ? "Stop (R)" : "Record a take (R)"}
        >
          <span className={live ? styles.recStop : styles.recDot} aria-hidden="true" />
          <span>{rec === "recording" ? formatClock(recorder.recElapsed) : rec === "countdown" ? "Cancel" : "Record"}</span>
        </button>
      ) : null}
      <TakesMenu recorder={recorder} />
    </div>
  );
}

function TakesMenu({ recorder }: { recorder: FilmRecorder }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  if (recorder.takes.length === 0) return null;
  const unsaved = recorder.takes.filter((take) => !take.saved).length;

  return (
    <div className={styles.takes} ref={ref}>
      <button type="button" className={styles.takesButton} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Takes <b>{recorder.takes.length}</b>
        {unsaved > 0 ? <span className={styles.unsavedDot} title={`${unsaved} not saved yet`} /> : null}
      </button>
      {open ? (
        <div className={styles.takesMenu} role="menu">
          {recorder.takes.map((take) => (
            <div key={take.id} className={styles.takeRow}>
              <button
                type="button"
                className={styles.takeOpen}
                onClick={() => {
                  recorder.openReview(take.id);
                  setOpen(false);
                }}
              >
                <span>Take {take.n}</span>
                <small>
                  {formatClock(take.durationS)} · {take.saved ? "Saved" : "Not saved"}
                </small>
              </button>
              <button type="button" className={styles.iconButton} onClick={() => recorder.saveTake(take.id)} aria-label={`Save take ${take.n}`} title="Save to computer">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
              </button>
              <button type="button" className={styles.iconButton} onClick={() => recorder.discardTake(take.id)} aria-label={`Delete take ${take.n}`} title="Delete">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
          ))}
          <p className={styles.takesNote}>Takes stay in this tab until you save them.</p>
        </div>
      ) : null}
    </div>
  );
}

/** The creator's own picture, close to the lens so their eyes stay up. */
export function CameraCard({
  recorder,
  videoRef,
  meterRef,
}: {
  recorder: FilmRecorder;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  meterRef: React.RefObject<HTMLSpanElement | null>;
}) {
  const [position, setPosition] = useState<CamPosition>("top");
  const [settings, setSettings] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only preference load after hydration
      if (localStorage.getItem(POSITION_KEY) === "corner") setPosition("corner");
    } catch {
      /* a convenience */
    }
  }, []);

  if (recorder.cam === "off") return null;
  const live = recorder.rec !== "idle";

  const move = () => {
    const next = position === "top" ? "corner" : "top";
    setPosition(next);
    try {
      localStorage.setItem(POSITION_KEY, next);
    } catch {
      /* a convenience */
    }
  };

  return (
    <div
      className={`${styles.card} ${position === "top" ? styles.cardTop : styles.cardCorner}${recorder.rec === "recording" ? ` ${styles.cardLive}` : ""}`}
    >
      <div className={styles.frame}>
        <video ref={videoRef} muted playsInline className={styles.preview} />
        {recorder.rec === "recording" ? (
          <span className={styles.recBadge}>
            <i aria-hidden="true" /> REC {formatClock(recorder.recElapsed)}
          </span>
        ) : null}
        {recorder.cam === "starting" ? <span className={styles.frameNote}>Starting camera…</span> : null}
        {recorder.cam === "error" ? (
          <div className={styles.frameNote}>
            <p>{recorder.camError}</p>
            <button type="button" className={styles.retry} onClick={recorder.retryCamera}>
              Try again
            </button>
          </div>
        ) : null}
        <div className={styles.tools}>
          <span className={styles.meter} title="Mic level" aria-hidden="true">
            <span ref={meterRef} />
          </span>
          <button type="button" className={styles.iconButton} onClick={() => setSettings((value) => !value)} aria-pressed={settings} aria-label="Camera and mic" title="Camera and mic" disabled={live}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
          </button>
          <button type="button" className={styles.iconButton} onClick={move} aria-label="Move camera" title={position === "top" ? "Move to corner" : "Move under the lens"}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" />{position === "top" ? <rect x="12" y="12" width="6" height="5" rx="1" fill="currentColor" /> : <rect x="9" y="7" width="6" height="5" rx="1" fill="currentColor" />}</svg>
          </button>
          <button type="button" className={styles.iconButton} onClick={recorder.closeCamera} aria-label="Turn off camera" title="Turn off camera" disabled={live}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </div>
      {settings && !live ? (
        <div className={styles.devices}>
          <label>
            <span>Camera</span>
            <select value={recorder.cameraId} onChange={(event) => recorder.setCameraId(event.target.value)}>
              <option value="">Default</option>
              {recorder.cameras.map((device) => (
                <option key={device.id} value={device.id}>{device.label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Mic</span>
            <select value={recorder.micId} onChange={(event) => recorder.setMicId(event.target.value)}>
              <option value="">Default</option>
              {recorder.mics.map((device) => (
                <option key={device.id} value={device.id}>{device.label}</option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
    </div>
  );
}

export function Countdown({ recorder }: { recorder: FilmRecorder }) {
  if (recorder.rec !== "countdown" || recorder.countdown <= 0) return null;
  return (
    <div className={styles.countdown} aria-live="assertive">
      <span key={recorder.countdown}>{recorder.countdown}</span>
      <small>Recording starts with the script</small>
    </div>
  );
}

/** After a take: watch it back, save it, or go again from where it began. */
export function TakeReview({
  recorder,
  onRetake,
}: {
  recorder: FilmRecorder;
  onRetake: (take: FilmTake) => void;
}) {
  const take = recorder.review;
  if (!take) return null;

  return (
    <div className={styles.scrim} role="dialog" aria-modal="true" aria-label={`Take ${take.n}`} onClick={recorder.closeReview}>
      <div className={styles.review} onClick={(event) => event.stopPropagation()}>
        <header className={styles.reviewHead}>
          <div>
            <h2>Take {take.n}</h2>
            <p>
              {formatClock(take.durationS)} · {formatSize(take.blob.size)}
              {take.saved ? " · Saved" : ""}
            </p>
          </div>
          <button type="button" className={styles.iconButton} onClick={recorder.closeReview} aria-label="Close" title="Close (Esc)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>
        <video key={take.id} src={take.url} controls playsInline className={styles.playback} />
        <footer className={styles.reviewFoot}>
          <button type="button" className={styles.ghost} onClick={() => recorder.discardTake(take.id)}>
            Delete
          </button>
          <button type="button" className={styles.ghost} onClick={() => onRetake(take)} title="Keep this take and record again from where it began">
            Retake
          </button>
          <button type="button" className={styles.primary} onClick={() => recorder.saveTake(take.id)}>
            {take.saved ? "Save again" : "Save to computer"}
          </button>
        </footer>
      </div>
    </div>
  );
}
