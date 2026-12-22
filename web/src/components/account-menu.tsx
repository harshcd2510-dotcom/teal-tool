"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { disconnect, signInWithGoogle } from "@/app/actions";
import { navAccountAction, type NavAccount } from "@/app/nav-actions";
import { HELP_OPEN_EVENT } from "@/components/help/help-sheet";
import { useTheme } from "@/components/theme-provider";

/** Kept across client navigations so the chip doesn't flash on every page. */
let cached: NavAccount | null | undefined;

function initials(text: string) {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "T";
}

const ICONS = {
  account: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
  settings:
    "M10.3 4.3c.4-1.8 2.9-1.8 3.4 0a1.7 1.7 0 002.5 1c1.6-.9 3.3.8 2.4 2.4a1.7 1.7 0 001 2.6c1.8.4 1.8 2.9 0 3.4a1.7 1.7 0 00-1 2.5c.9 1.6-.8 3.3-2.4 2.4a1.7 1.7 0 00-2.6 1c-.4 1.8-2.9 1.8-3.4 0a1.7 1.7 0 00-2.5-1c-1.6.9-3.3-.8-2.4-2.4a1.7 1.7 0 00-1-2.6c-1.8-.4-1.8-2.9 0-3.4a1.7 1.7 0 001-2.5c-.9-1.6.8-3.3 2.4-2.4 1 .6 2.3.1 2.6-1zM15 12a3 3 0 11-6 0 3 3 0 016 0z",
  billing: "M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zM3 10h18",
  usage: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  help: "M12 22a10 10 0 100-20 10 10 0 000 20zM9.1 9a3 3 0 015.8 1c0 2-3 3-3 3M12 17h.01",
  contact: "M4 6h16a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V7a1 1 0 011-1zM3 7l9 6 9-6",
  logout: "M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3",
  dark: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  light:
    "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  system: "M3 5h18v11H3zM8 20h8M12 16v4",
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function Item({ href, icon, children, onClick }: { href: string; icon: keyof typeof ICONS; children: ReactNode; onClick: () => void }) {
  return (
    <Link href={href} role="menuitem" className="acct-item" onClick={onClick}>
      <Icon name={icon} />
      {children}
    </Link>
  );
}

/** Sidebar footer: the person using Teal Tool, opening a menu for account, settings, usage, help and (when signed in with Google) log out. */
export function AccountMenu({ railed, onNavigate }: { railed: boolean; onNavigate?: () => void }) {
  const [account, setAccount] = useState<NavAccount | null | undefined>(cached);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { theme, setTheme, resolvedTheme } = useTheme();

  useEffect(() => {
    let live = true;
    navAccountAction()
      .then((next) => {
        cached = next;
        if (live) setAccount(next);
      })
      .catch(() => {
        if (live) setAccount((current) => current ?? null);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    onNavigate?.();
  };
  const themeLabel = theme === "system" ? `System (${resolvedTheme === "dark" ? "dark" : "light"})` : theme === "dark" ? "Dark" : "Light";
  const cycleTheme = () => setTheme(theme === "system" ? "dark" : theme === "dark" ? "light" : "system");
  const themeRow = (
    <button type="button" role="menuitem" className="acct-item" onClick={cycleTheme}>
      <Icon name={theme === "dark" ? "dark" : theme === "light" ? "light" : "system"} />
      Theme
      <span className="acct-item-hint">{themeLabel}</span>
    </button>
  );

  if (account === null) {
    return (
      <div className="acct-signed-out">
        <form action={signInWithGoogle}>
          <button className="btn-secondary w-full">{railed ? "In" : "Sign in"}</button>
        </form>
      </div>
    );
  }

  const name = account?.name ?? account?.email ?? "";
  const sub = account?.plan ? `${account.plan} plan` : "";

  return (
    <div className="acct" ref={rootRef}>
      {account?.creditsLeft != null ? (
        <div className="acct-credits nav-label">
          <span>
            Credits: <strong>{account.creditsLeft.toLocaleString("en-US")}</strong>
          </span>
          {account.local ? null : (
            <Link href="/settings?tab=usage" onClick={onNavigate}>
              Usage
            </Link>
          )}
        </div>
      ) : null}
      {open ? (
        <div className="acct-menu" role="menu" aria-label="Account">
          <div className="acct-menu-head">
            <strong>{account?.name ?? "Signed in"}</strong>
            {account?.email ? <span>{account.email}</span> : null}
          </div>
          <div className="acct-menu-group">
            <Item href="/account" icon="account" onClick={close}>Account</Item>
            <Item href="/settings" icon="settings" onClick={close}>Settings</Item>
            <Item href="/settings?tab=usage" icon="usage" onClick={close}>Usage</Item>
          </div>
          <div className="acct-menu-group">
            <button
              type="button"
              role="menuitem"
              className="acct-item"
              onClick={() => {
                close();
                window.dispatchEvent(new Event(HELP_OPEN_EVENT));
              }}
            >
              <Icon name="help" />
              Help
              <span className="acct-item-hint">?</span>
            </button>
            {themeRow}
          </div>
          {account?.local ? null : (
          <div className="acct-menu-group">
            <form action={disconnect}>
              <button role="menuitem" className="acct-item is-danger">
                <Icon name="logout" />
                Log out
              </button>
            </form>
          </div>
          )}
        </div>
      ) : null}
      <button
        type="button"
        className="acct-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={railed ? `Account: ${name}` : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="acct-avatar" aria-hidden="true">
          {account?.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={account.image} alt="" referrerPolicy="no-referrer" />
          ) : (
            initials(name)
          )}
        </span>
        <span className="acct-who nav-label">
          <strong>{account ? name : " "}</strong>
          <small>{sub || " "}</small>
        </span>
        <svg className="acct-caret nav-label" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
        </svg>
      </button>
    </div>
  );
}
