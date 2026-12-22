"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";

type Side = "top" | "bottom" | "right";

/** Moving from one tipped control to the next shows the next tip at once, like a toolbar. */
let lastClosedAt = 0;
const WARM_MS = 400;
const GAP = 8;
const EDGE = 8;

/**
 * Hover tip (help layer, 2026-10-08): one short line that says what a control does. It opens on
 * mouse hover after a short pause or on keyboard focus, never on touch (a tap is the control's own
 * action), never while the control's menu is open, and closes on click, scroll or Escape. It
 * renders in a portal, so scrolling rows (stage tabs, the sidebar) never clip it.
 *
 * The wrapper is `display: contents`, so the child keeps its place in flex and grid layouts.
 */
export function Tip({
  text,
  label,
  side = "top",
  delay = 450,
  children,
}: {
  /** The line itself. */
  text: string;
  /** An optional bold lead-in, e.g. the nav label when the sidebar is a rail. */
  label?: string;
  side?: Side;
  delay?: number;
  /** One element: the control the tip describes. */
  children: ReactElement;
}) {
  const id = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const timer = useRef(0);
  const suppressed = useRef(false);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const target = () => wrapRef.current?.firstElementChild as HTMLElement | null;

  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen((was) => {
      if (was) lastClosedAt = Date.now();
      return false;
    });
  }, []);

  const place = useCallback(() => {
    const el = target();
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (side === "right") setPos({ left: r.right + GAP + 2, top: r.top + r.height / 2 });
    else if (side === "bottom") setPos({ left: r.left + r.width / 2, top: r.bottom + GAP });
    else setPos({ left: r.left + r.width / 2, top: r.top - GAP });
  }, [side]);

  const show = (instant: boolean) => {
    const el = target();
    if (!el || suppressed.current || el.getAttribute("aria-expanded") === "true") return;
    window.clearTimeout(timer.current);
    const go = () => {
      place();
      setOpen(true);
    };
    if (instant || Date.now() - lastClosedAt < WARM_MS) go();
    else timer.current = window.setTimeout(go, delay);
  };

  // Keep the tip inside the window once its width is known.
  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!open || !tip || !pos || side === "right") return;
    const half = tip.offsetWidth / 2;
    const left = Math.min(Math.max(pos.left, EDGE + half), window.innerWidth - EDGE - half);
    tip.style.left = `${left}px`;
  }, [open, pos, side]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close]);

  // Point the control at the tip while it shows. Done on the DOM node, because a child rendered by
  // a server component reaches here as a lazy element whose props can't be cloned.
  useEffect(() => {
    const el = target();
    if (!open || !el) return;
    const before = el.getAttribute("aria-describedby");
    el.setAttribute("aria-describedby", before ? `${before} ${id}` : id);
    return () => {
      if (before) el.setAttribute("aria-describedby", before);
      else el.removeAttribute("aria-describedby");
    };
  }, [open, id]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <span
      ref={wrapRef}
      className="tip-anchor"
      onPointerOver={(event) => {
        if (event.pointerType !== "mouse") return;
        if (wrapRef.current?.contains(event.relatedTarget as Node | null)) return;
        show(false);
      }}
      onPointerOut={(event) => {
        if (wrapRef.current?.contains(event.relatedTarget as Node | null)) return;
        suppressed.current = false;
        close();
      }}
      onPointerDown={() => {
        // Clicking the control is using it: stay quiet until the pointer leaves.
        suppressed.current = true;
        close();
      }}
      onFocus={(event) => {
        if ((event.target as HTMLElement).matches?.(":focus-visible")) show(true);
      }}
      onBlur={close}
    >
      {children}
      {open && pos
        ? createPortal(
            <span
              ref={tipRef}
              id={id}
              role="tooltip"
              className={`tip is-${side}`}
              style={{ left: pos.left, top: pos.top }}
            >
              {label ? <b>{label}</b> : null}
              {text}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
