"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { HelpButton, HelpHost } from "@/components/help/help-sheet";
import { Tip } from "@/components/help/tip";
import { NAV_HELP } from "@/lib/help/copy";
import { AccountMenu } from "@/components/account-menu";
import {
  navItemIsActive,
  type NavItem as ActiveNavItem,
} from "@/lib/nav/active";

export type NavItem =
  | "home"
  | "work"
  | "analytics"
  | "identity"
  | "library"
  | "tools"
  | "teleprompter"
  | "settings"
  | "account";

const MAIN_NAV = [
  {
    id: "home" as const,
    label: "Home",
    href: "/",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
        />
      </svg>
    ),
  },
  {
    id: "work" as const,
    label: "My Work",
    href: "/work",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
        />
      </svg>
    ),
  },
  {
    id: "analytics" as const,
    label: "Insights (beta)",
    href: "/analytics",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
        />
      </svg>
    ),
  },
  {
    id: "identity" as const,
    label: "Identity",
    href: "/identity",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M5.121 17.804A13.937 13.937 0 0112 16c2.5 0 4.847.655 6.879 1.804M15 10a3 3 0 11-6 0 3 3 0 016 0zm6 2a9 9 0 11-18 0 9 9 0 0118 0z"
        />
      </svg>
    ),
  },
  {
    id: "library" as const,
    label: "Library",
    href: "/library",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
        />
      </svg>
    ),
  },
  {
    id: "tools" as const,
    label: "Tools",
    href: "/tools",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"
        />
      </svg>
    ),
  },
  {
    id: "teleprompter" as const,
    label: "Teleprompter",
    href: "/teleprompter",
    icon: (
      <svg
        className="w-4 h-4"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 5h16v11H4zM8 20h8M12 16v4M7 9h10M7 12h6" />
      </svg>
    ),
  },
];

function NavLink({
  item,
  current,
  pathname,
  onNavigate,
  railed,
}: {
  item: (typeof MAIN_NAV)[number];
  current?: NavItem;
  pathname: string;
  onNavigate: () => void;
  /** Icon rail: the label is hidden, so the tip leads with it. */
  railed: boolean;
}) {
  const active = navItemIsActive(item.id as ActiveNavItem, {
    current,
    pathname,
  });
  return (
    <Tip side="right" text={NAV_HELP[item.id]} label={railed ? item.label : undefined} delay={500}>
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={railed ? item.label : undefined}
      className={`nav-link flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${active ? "bg-[var(--bg-tile-active)] text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--bg-tile-hover)]"}`}
    >
      <span
        className={`${active ? "text-[var(--accent-teal)]" : "text-[var(--text-muted)]"}`}
      >
        {item.icon}
      </span>
      <span className="nav-label">{item.label}</span>
    </Link>
    </Tip>
  );
}

export function AppNav({ current }: { current?: NavItem }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [railed, setRailed] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the pre-paint attribute after hydration
    setRailed(document.documentElement.dataset.nav === "rail");
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b" && !event.shiftKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, textarea, [contenteditable='true']")) return;
        event.preventDefault();
        document.getElementById("nav-rail-toggle")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const toggleRail = () => {
    const next = !railed;
    setRailed(next);
    document.documentElement.dataset.nav = next ? "rail" : "full";
    try {
      localStorage.setItem("teal-nav", next ? "rail" : "full");
    } catch {
      /* convenience only */
    }
  };
  const pathname = usePathname();

  const close = () => setMobileOpen(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const desktop = window.matchMedia("(min-width: 768px)");
    const onDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileOpen(false);
    };
    desktop.addEventListener("change", onDesktop);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const links = drawerRef.current?.querySelectorAll<HTMLElement>("a,button");
    links?.[0]?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileOpen(false);
      if (event.key === "Tab" && links?.length) {
        const first = links[0],
          last = links[links.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      desktop.removeEventListener("change", onDesktop);
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [mobileOpen]);

  const navContent = (
    <div className="flex flex-col min-h-full justify-between gap-6 p-4 text-xs select-none">
      <div className="space-y-10">
        <div className="nav-top">
        <Link
          href="/"
          onClick={close}
          className="flex items-center gap-2.5 group px-2 pt-1 min-w-0"
        >
          <BrandMark />
          <div className="nav-label">
            <span className="text-sm font-extrabold tracking-tight text-[var(--text-primary)] block leading-none">
              Teal Tool
            </span>
          </div>
        </Link>
        <button
          type="button"
          id="nav-rail-toggle"
          className="nav-rail-toggle"
          onClick={toggleRail}
          aria-label={railed ? "Expand sidebar" : "Collapse sidebar"}
          title={`${railed ? "Expand" : "Collapse"} sidebar (⌘B)`}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M9 4v16" />
            <path d={railed ? "M13 10l2 2-2 2" : "M16 10l-2 2 2 2"} />
          </svg>
        </button>
        </div>

        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {MAIN_NAV.map((item) => (
            <NavLink
              key={item.id}
              item={item}
              current={current}
              pathname={pathname}
              onNavigate={close}
              railed={railed}
            />
          ))}
        </nav>
      </div>

      <div className="flex flex-col gap-2 pt-4 border-t border-[var(--border-subtle)]">
        <HelpButton railed={railed} onOpen={close} />
        <AccountMenu railed={railed} onNavigate={close} />
      </div>
    </div>
  );

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <HelpHost />
      <aside className="hidden md:flex fixed inset-y-0 left-0 z-30 app-sidebar flex-col overflow-y-auto bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)]">
        {navContent}
      </aside>

      <header className="sticky top-0 z-40 flex items-center justify-between px-4 py-3 md:hidden bg-[var(--bg-sidebar)] border-b border-[var(--border-subtle)] backdrop-blur">
        <Link href="/" className="flex items-center gap-2">
          <BrandMark size={28} />
          <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
            Teal Tool
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-label="Toggle navigation menu"
          aria-expanded={mobileOpen}
          aria-controls="mobile-navigation"
        >
          <svg
            className="w-5 h-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            {mobileOpen ? (
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            ) : (
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M4 6h16M4 12h16M4 18h16"
              />
            )}
          </svg>
        </button>
      </header>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileOpen(false)}
          />
          <div
            id="mobile-navigation"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative flex flex-col w-64 max-w-[80vw] bg-[var(--bg-sidebar)] h-full z-10 border-r border-[var(--border-subtle)]"
          >
            <div className="flex justify-end px-4 pt-3 shrink-0">
              <button
                type="button"
                onClick={close}
                aria-label="Close navigation menu"
                className="min-h-11 px-3 rounded-lg text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-tile-hover)]"
              >
                Close ×
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{navContent}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  // Every page follows the chosen theme; only Film Mode stays dark on its own.
  return (
    <div id="main-content" tabIndex={-1} className="app-shell">
      {children}
    </div>
  );
}
