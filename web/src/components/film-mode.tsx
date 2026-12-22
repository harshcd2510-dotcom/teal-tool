"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FilmModeView } from "@/lib/settings/production";
import { IN_BROWSER_CAPTURE_ENABLED } from "@/lib/videos/film-capture";
import { CameraCard, Countdown, RecordControls, TakeReview } from "@/components/film/film-recorder";
import { useFilmRecorder, type FilmTake } from "@/components/film/use-film-recorder";
import { formatClock, formatEst } from "@/lib/videos/format";

export type FilmSection = {
  id: string;
  idx: number;
  startLabel: string;
  estS: number;
  title: string;
  talkingPoints: string;
  fullScript: string;
  visualCue: string;
  locked: boolean;
};

type Prefs = {
  size: number;
  margin: number;
  speed: number;
  align: "left" | "center";
  bg: string;
  ink: string;
};

const DEFAULT_PREFS: Prefs = { size: 48, margin: 12, speed: 3, align: "center", bg: "#070B0C", ink: "#F5F9FA" };
const PREFS_KEY = "teal-prompter-prefs";

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");
    return raw && typeof raw === "object" ? { ...DEFAULT_PREFS, ...raw } : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Pixels per second for speed 1–10: slow enough to read at 1, brisk at 10. */
const pxPerSecond = (speed: number) => 12 + speed * 14;

/**
 * Film Mode is a teleprompter: the whole script in one full-screen scroll,
 * with the controls a prompter needs (speed, size, margin, colours) and
 * nothing else in the way. Film turns the camera on; a take records while
 * the script rolls and is saved to the creator's computer.
 */
export function FilmMode({
  backHref,
  backLabel = "Back to Script",
  title,
  sections,
  initialIndex,
  initialMode = "script",
}: {
  /** Where ← and Esc go, e.g. the Video's Script tab or the paste screen. */
  backHref: string;
  backLabel?: string;
  title: string;
  sections: FilmSection[];
  initialIndex: number;
  initialMode?: FilmModeView;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<FilmModeView>(initialMode);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState(initialIndex);
  const [idle, setIdle] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const offset = useRef(0);

  const getScroll = useCallback(() => stageRef.current?.scrollTop ?? 0, []);
  const onTakeStart = useCallback(() => setPlaying(true), []);
  const onTakeStop = useCallback(() => setPlaying(false), []);
  const { videoRef: camRef, meterRef, ...recorder } = useFilmRecorder({ title, getScroll, onTakeStart, onTakeStop });

  const retake = (take: FilmTake) => {
    const stage = stageRef.current;
    if (stage) {
      stage.scrollTop = take.startScroll;
      offset.current = take.startScroll;
    }
    recorder.startTake();
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only prefs load after hydration
    setPrefs(readPrefs());
  }, []);

  const update = (patch: Partial<Prefs>) =>
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* prefs are a convenience */
      }
      return next;
    });

  const jumpTo = useCallback((index: number) => {
    const stage = stageRef.current;
    const target = stage?.querySelector<HTMLElement>(`[data-part="${index}"]`);
    if (!stage || !target) return;
    stage.scrollTo({ top: Math.max(0, target.offsetTop - stage.clientHeight * 0.3), behavior: "smooth" });
  }, []);

  // Start at the requested section.
  useEffect(() => {
    const stage = stageRef.current;
    const target = stage?.querySelector<HTMLElement>(`[data-part="${initialIndex}"]`);
    if (stage && target) stage.scrollTop = Math.max(0, target.offsetTop - stage.clientHeight * 0.3);
  }, [initialIndex]);

  // Smooth auto-scroll.
  useEffect(() => {
    if (!playing) return;
    const stage = stageRef.current;
    if (!stage) return;
    let raf = 0;
    let last = performance.now();
    offset.current = stage.scrollTop;
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      offset.current += pxPerSecond(prefs.speed) * dt;
      stage.scrollTop = offset.current;
      if (stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 1) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, prefs.speed]);

  // Clock runs while playing.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [playing]);

  // Controls fade while reading.
  useEffect(() => {
    if (!playing) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- controls reappear as soon as playback stops
      setIdle(false);
      return;
    }
    let timer = window.setTimeout(() => setIdle(true), 2200);
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), 2200);
    };
    window.addEventListener("pointermove", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
    };
  }, [playing]);

  const onScroll = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const max = stage.scrollHeight - stage.clientHeight;
    setProgress(max > 0 ? stage.scrollTop / max : 0);
    if (!playing) offset.current = stage.scrollTop;
    const line = stage.scrollTop + stage.clientHeight * 0.35;
    const parts = Array.from(stage.querySelectorAll<HTMLElement>("[data-part]"));
    let active = 0;
    for (const part of parts) if (part.offsetTop <= line) active = Number(part.dataset.part);
    setCurrent(active);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const leaveOk = () =>
    recorder.takes.every((take) => take.saved) ||
    window.confirm("You have takes you haven't saved. Leave and lose them?");

  const toggleRecord = () => {
    if (!IN_BROWSER_CAPTURE_ENABLED) return;
    if (recorder.cam === "off") recorder.openCamera();
    else if (recorder.rec !== "idle") void recorder.stopTake();
    else recorder.startTake();
  };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      )
        return;
      if (recorder.review) {
        if (event.key === "Escape") recorder.closeReview();
        return;
      }
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        toggleRecord();
      } else if (event.key === "Escape" && recorder.rec === "countdown") {
        void recorder.stopTake();
      } else if (event.key === "Escape" && !document.fullscreenElement && recorder.rec === "idle") {
        if (leaveOk()) router.push(backHref);
      } else if (event.key === " ") {
        event.preventDefault();
        setPlaying((value) => !value);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        update({ speed: Math.min(10, prefs.speed + 1) });
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        update({ speed: Math.max(1, prefs.speed - 1) });
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        jumpTo(Math.min(sections.length - 1, current + 1));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        jumpTo(Math.max(0, current - 1));
      } else if (event.key === "f" || event.key === "F") {
        toggleFullscreen();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (sections.length === 0) return null;
  const totalS = sections.reduce((sum, section) => sum + section.estS, 0);

  return (
    <main
      ref={rootRef}
      className={`prompter${idle ? " is-idle" : ""}`}
      style={{ background: prefs.bg, color: prefs.ink }}
    >
      <header className="prompter-bar">
        <Link href={backHref} className="prompter-back"
          title={`${backLabel} (Esc)`}
          onClick={(event) => {
            if (!leaveOk()) event.preventDefault();
          }}
        >
          ←
        </Link>
        <button
          type="button"
          className="prompter-play"
          onClick={() => setPlaying((value) => !value)}
          aria-label={playing ? "Pause" : "Play"}
          title="Play / pause (Space)"
        >
          {playing ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
          )}
        </button>
        {IN_BROWSER_CAPTURE_ENABLED ? <RecordControls recorder={recorder} /> : null}

        <div className="prompter-seg" role="group" aria-label="Text">
          <button type="button" aria-pressed={mode === "script"} onClick={() => setMode("script")}>Script</button>
          <button type="button" aria-pressed={mode === "talking"} onClick={() => setMode("talking")}>Points</button>
        </div>

        <div className="prompter-seg" role="group" aria-label="Alignment">
          <button type="button" aria-pressed={prefs.align === "left"} onClick={() => update({ align: "left" })} aria-label="Align left" title="Align left">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h14" /></svg>
          </button>
          <button type="button" aria-pressed={prefs.align === "center"} onClick={() => update({ align: "center" })} aria-label="Align centre" title="Align centre">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M5 18h14" /></svg>
          </button>
        </div>

        <label className="prompter-slider">
          <span>Size <b>{prefs.size}px</b></span>
          <input type="range" min={24} max={96} step={2} value={prefs.size} onChange={(e) => update({ size: Number(e.target.value) })} />
        </label>
        <label className="prompter-slider">
          <span>Margin <b>{prefs.margin}%</b></span>
          <input type="range" min={0} max={30} value={prefs.margin} onChange={(e) => update({ margin: Number(e.target.value) })} />
        </label>
        <label className="prompter-slider">
          <span>Speed <b>{prefs.speed}</b></span>
          <input type="range" min={1} max={10} value={prefs.speed} onChange={(e) => update({ speed: Number(e.target.value) })} />
        </label>

        <label className="prompter-swatch" title="Background colour">
          <input type="color" value={prefs.bg} onChange={(e) => update({ bg: e.target.value })} aria-label="Background colour" />
          <span>Background</span>
        </label>
        <label className="prompter-swatch" title="Text colour">
          <input type="color" value={prefs.ink} onChange={(e) => update({ ink: e.target.value })} aria-label="Text colour" />
          <span>Text</span>
        </label>

        <div className="prompter-right">
          <span className="prompter-clock" title="Time reading / planned">
            {formatClock(elapsed)} <small>/ {formatEst(totalS)}</small>
          </span>
          <button type="button" className="prompter-icon" onClick={toggleFullscreen} aria-label="Full screen" title="Full screen (F)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </button>
        </div>
      </header>

      <div className="prompter-progress" aria-hidden="true">
        <span style={{ width: `${progress * 100}%` }} />
      </div>

      <div
        ref={stageRef}
        className="prompter-stage"
        onScroll={onScroll}
        aria-label={title}
        style={{ paddingInline: `${prefs.margin}%` }}
      >
        <div className="prompter-guide" aria-hidden="true" />
        <div
          className="prompter-copy"
          style={{ fontSize: prefs.size, textAlign: prefs.align }}
        >
          {sections.map((section, index) => {
            const text = mode === "script" ? section.fullScript : section.talkingPoints;
            return (
              <section key={section.id} data-part={index} className={index === current ? "is-current" : undefined}>
                <h2>{section.title}</h2>
                {text
                  .split(/\n\s*\n/)
                  .map((block) => block.trim())
                  .filter(Boolean)
                  .map((block, i) => (
                    <p key={i}>{block}</p>
                  ))}
              </section>
            );
          })}
          <p className="prompter-end">— End —</p>
        </div>
      </div>

      <footer className="prompter-foot">
        <nav className="prompter-parts" aria-label="Sections">
          {sections.map((section, index) => (
            <button
              key={section.id}
              type="button"
              aria-current={index === current ? "step" : undefined}
              onClick={() => jumpTo(index)}
              title={`${section.startLabel} · ${section.title}`}
            >
              {section.title}
            </button>
          ))}
        </nav>
        <span className="prompter-keys">
          Space play · ↑↓ speed · ←→ section{IN_BROWSER_CAPTURE_ENABLED ? " · R record" : ""} · F full screen
        </span>
      </footer>

      {IN_BROWSER_CAPTURE_ENABLED ? (
        <>
          <CameraCard recorder={recorder} videoRef={camRef} meterRef={meterRef} />
          <Countdown recorder={recorder} />
          <TakeReview recorder={recorder} onRetake={retake} />
        </>
      ) : null}
    </main>
  );
}
