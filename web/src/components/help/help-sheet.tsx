"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { resetTipsAction } from "@/app/help-actions";
import { TealMark } from "@/components/brand-mark";
import { Tip } from "@/components/help/tip";
import {
  HELP_AFTER,
  HELP_LEDE,
  HELP_PLACES,
  HELP_WORDS,
  NAV_HELP,
  STAGE_HELP,
  STAGE_ORDER,
} from "@/lib/help/copy";

/** Opens Help from anywhere: the sidebar button, or `?` outside a text field. */
export const HELP_OPEN_EVENT = "teal-help:open";

function HelpIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.7M12 17h.01" />
    </svg>
  );
}

/**
 * Sidebar "Help" (help layer, 2026-10-08). Pull, not push: nothing opens by itself. The button only
 * asks `HelpHost` to open, so it also works from the mobile drawer, which closes as you tap.
 */
export function HelpButton({ railed, onOpen }: { railed: boolean; onOpen?: () => void }) {
  return (
    <Tip side="right" text={NAV_HELP.help} label={railed ? "Help" : undefined} delay={500}>
      <button
        type="button"
        onClick={() => {
          onOpen?.();
          window.dispatchEvent(new Event(HELP_OPEN_EVENT));
        }}
        aria-haspopup="dialog"
        aria-label={railed ? "Help" : undefined}
        className="nav-link nav-help w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tile-hover)]"
      >
        <span className="text-[var(--text-muted)]">
          <HelpIcon />
        </span>
        <span className="nav-label">Help</span>
      </button>
    </Tip>
  );
}

/** The one Help sheet on a page (mounted by `AppNav`): opens on `HELP_OPEN_EVENT` or `?`. */
export function HelpHost() {
  const [open, setOpen] = useState(false);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const openSheet = () => {
      returnTo.current = document.activeElement as HTMLElement | null;
      setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      event.preventDefault();
      openSheet();
    };
    window.addEventListener(HELP_OPEN_EVENT, openSheet);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(HELP_OPEN_EVENT, openSheet);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    const back = returnTo.current;
    requestAnimationFrame(() => {
      if (back?.isConnected) back.focus();
    });
  }, []);

  return open ? <HelpSheet onClose={close} /> : null;
}

function HelpSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const sheetRef = useRef<HTMLElement>(null);
  const [resetting, startReset] = useTransition();
  const [resetNote, setResetNote] = useState<string | null>(null);

  useEffect(() => {
    const sheet = sheetRef.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheet?.querySelector<HTMLElement>(".help-close")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (event.key !== "Tab" || !sheet) return;
      const focusable = sheet.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), summary");
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div className="help-layer">
      <div className="help-scrim" onClick={onClose} aria-hidden="true" />
      <aside ref={sheetRef} className="help-sheet" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <header className="help-head">
          <span className="help-mark" aria-hidden="true">
            <TealMark size={22} />
          </span>
          <h2 id="help-title">How Teal Tool works</h2>
          <button type="button" className="help-close" onClick={onClose} aria-label="Close help" title="Close (Esc)">
            ×
          </button>
        </header>

        <div className="help-body">
          <section aria-labelledby="help-loop">
            <h3 id="help-loop" className="sr-only">
              The loop
            </h3>
            <p className="help-lede">{HELP_LEDE}</p>
            <ol className="help-steps">
              {STAGE_ORDER.map((stage) => (
                <li key={stage}>
                  <b>{STAGE_HELP[stage].label}</b>
                  <span>{STAGE_HELP[stage].tip}</span>
                </li>
              ))}
            </ol>
            <p className="help-after">{HELP_AFTER}</p>
          </section>

          {/* Reference, folded: open the one you came for. */}
          <div className="help-more">
            <details>
              <summary>Where things live</summary>
              <dl className="help-list">
                {HELP_PLACES.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.body}</dd>
                  </div>
                ))}
              </dl>
            </details>
            <details>
              <summary>Words you’ll see</summary>
              <dl className="help-list">
                {HELP_WORDS.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.body}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>
        </div>

        <footer className="help-foot">
          <button
            type="button"
            className="btn-secondary"
            disabled={resetting}
            onClick={() =>
              startReset(async () => {
                const result = await resetTipsAction();
                setResetNote(result.ok ? "Tips are back." : null);
                if (result.ok) router.refresh();
              })
            }
          >
            {resetting ? "…" : "Show tips again"}
          </button>
          <a href="https://github.com/harshcd2510-dotcom/teal-tool#readme" className="link-quiet" target="_blank" rel="noreferrer">
            Still stuck? Read the README →
          </a>
          {resetNote ? (
            <p role="status" className="help-note">
              {resetNote}
            </p>
          ) : null}
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
