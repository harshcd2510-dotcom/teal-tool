"use client";

import { useEffect, type RefObject } from "react";

/** Shared pieces for the Home composer and the Tool composers (+ menu, chips). */

const ICONS: Record<string, string> = {
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  note: "M4 6h16M4 12h16M4 18h10",
  library: "M4 19V5M9 19V5M14 19l-3-14M18 19l3-14",
  memory: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  identity: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  channel: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM10 9.5v5l4.5-2.5z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  off: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8",
};

export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function MenuItem({
  icon,
  label,
  meta,
  onClick,
}: {
  icon: string;
  label: string;
  meta?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" role="menuitem" className="menu-item" onClick={onClick}>
      <Icon name={icon} />
      {label}
      {meta ? <span className="menu-meta">{meta}</span> : null}
    </button>
  );
}

/** A menu row's label, with an optional quiet second line that says what it does. */
export function MenuText({ label, hint }: { label: string; hint?: string }) {
  return (
    <span className="menu-text">
      {label}
      {hint ? <small className="menu-hint">{hint}</small> : null}
    </span>
  );
}

/** A switch row in the + menu (Memory, Identity). */
export function MenuToggle({
  icon,
  label,
  hint,
  checked,
  disabled,
  onClick,
}: {
  icon: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      className="menu-item"
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
      <MenuText label={label} hint={hint} />
      <span className="switch" aria-hidden="true" />
    </button>
  );
}

export function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="chip">
      <span>{label}</span>
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove}>
        ×
      </button>
    </span>
  );
}

/** Close a popover menu on outside pointer-down or Escape. */
export function useMenuDismiss(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [ref, open, close]);
}
