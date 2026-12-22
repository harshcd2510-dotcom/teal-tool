"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDoctorChat,
  listDoctorChats,
  openDoctorChat,
  renameDoctorChat,
} from "@/app/analytics/doctor-actions";
import { PlusIcon, useMenuDismiss } from "@/components/composer-parts";
import { ChannelDoctor } from "@/components/channel-doctor";
import { ChannelDoctorThread, type DoctorLab } from "@/components/channel-doctor-thread";
import type { BestOffer } from "@/lib/llm/route-table";
import type { ContextChipOptions } from "@/lib/reference-library/context-pack";
import { SessionList } from "@/components/session-list";
import { relativeTime } from "@/lib/sessions/relative-time";
import { doctorThreadTitle, previewLine } from "@/lib/channel-doctor/titles";
import type { DoctorMessageRecord, DoctorThreadSummary } from "@/lib/channel-doctor/types";

const RECENT_IN_MENU = 8;

/** Keep `?chat=` in step with the open chat without re-rendering the page. */
function syncChatParam(threadId: string | null, full: boolean) {
  const url = new URL(window.location.href);
  url.searchParams.delete("q");
  if (threadId) url.searchParams.set("chat", threadId);
  else url.searchParams.set("chat", "new");
  if (full) url.searchParams.set("view", "full");
  else url.searchParams.delete("view");
  window.history.replaceState(null, "", url);
}

/**
 * Channel Doctor on Insights: a compact card with New chat + recent chats, and a full-window room
 * with the whole chat list beside the thread.
 */
export function ChannelDoctorRoom({
  messages,
  threadId,
  threads: initialThreads,
  initialPrompt,
  startFull = false,
  lab = null,
  best = null,
  context = null,
}: {
  context?: ContextChipOptions | null;
  messages: DoctorMessageRecord[];
  threadId: string | null;
  threads: DoctorThreadSummary[];
  initialPrompt: string;
  startFull?: boolean;
  lab?: DoctorLab;
  best?: BestOffer | null;
}) {
  const [full, setFull] = useState(startFull);
  const [railOpen, setRailOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [threads, setThreads] = useState(initialThreads);
  const [activeId, setActiveId] = useState(threadId);
  const [open, setOpen] = useState({ key: 0, messages, prompt: initialPrompt });
  const [loading, setLoading] = useState(false);
  const recentRef = useRef<HTMLDivElement>(null);
  useMenuDismiss(recentRef, recentOpen, () => setRecentOpen(false));

  useEffect(() => {
    if (!full) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setFull(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [full]);

  function toggleFull(next: boolean) {
    setFull(next);
    setRailOpen(false);
    syncChatParam(activeId, next);
  }

  function newChat() {
    setActiveId(null);
    setOpen((prev) => ({ key: prev.key + 1, messages: [], prompt: "" }));
    setRailOpen(false);
    setRecentOpen(false);
    syncChatParam(null, full);
  }

  async function selectChat(id: string) {
    setRailOpen(false);
    setRecentOpen(false);
    if (id === activeId) return;
    setLoading(true);
    try {
      const rows = await openDoctorChat(id);
      setActiveId(rows.length > 0 ? id : null);
      setOpen((prev) => ({ key: prev.key + 1, messages: rows, prompt: "" }));
      syncChatParam(rows.length > 0 ? id : null, full);
    } finally {
      setLoading(false);
    }
  }

  const onSaved = useCallback(
    (saved: DoctorMessageRecord[]) => {
      const id = saved[0]?.threadId;
      if (!id) return;
      const lastReply = [...saved].reverse().find((message) => message.role === "doctor");
      setActiveId(id);
      syncChatParam(id, full);
      setThreads((rows) => {
        const existing = rows.find((row) => row.id === id);
        const summary: DoctorThreadSummary = {
          id,
          channelId: existing?.channelId ?? "",
          title: existing?.title ?? (doctorThreadTitle(saved[0]?.body ?? "") || "New chat"),
          preview: previewLine(lastReply?.body ?? ""),
          updatedAt: new Date(),
        };
        return [summary, ...rows.filter((row) => row.id !== id)];
      });
    },
    [full],
  );

  async function rename(id: string, title: string) {
    const ok = await renameDoctorChat(id, title);
    if (ok) {
      const clean = doctorThreadTitle(title);
      setThreads((rows) => rows.map((row) => (row.id === id ? { ...row, title: clean } : row)));
    }
    return ok;
  }

  async function remove(id: string) {
    const ok = await deleteDoctorChat(id);
    if (ok) {
      setThreads((rows) => rows.filter((row) => row.id !== id));
      if (id === activeId) newChat();
    }
    return ok;
  }

  const search = useCallback((query: string) => listDoctorChats(query), []);
  const recent = threads.slice(0, RECENT_IN_MENU);

  return (
    <section
      id="channel-doctor"
      className={`doctor-card teal-card has-grain is-thread${full ? " is-full" : ""}${railOpen ? " rail-open" : ""}`}
      role={full ? "dialog" : undefined}
      aria-modal={full ? true : undefined}
      aria-label="Channel Doctor"
    >
      <div className="teal-card-hero">
        {full ? (
          <button
            type="button"
            className="teal-card-icon doctor-rail-toggle"
            aria-label={railOpen ? "Hide chats" : "Show chats"}
            aria-expanded={railOpen}
            onClick={() => setRailOpen(!railOpen)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h10" />
            </svg>
          </button>
        ) : null}
        <span className="doctor-avatar">
          <ChannelDoctor size={full ? 48 : 64} />
        </span>
        <div className="doctor-intro">
          <span className="doctor-badge">Channel Doctor</span>
          <h2 className="teal-card-name">
            Doctor <span>Teal</span>
          </h2>
        </div>
        <div className="teal-card-actions">
          {full ? null : (
            <>
              <button type="button" className="teal-card-icon" onClick={newChat} aria-label="New chat" title="New chat">
                <PlusIcon />
              </button>
              {threads.length > 0 ? (
                <div className="doctor-recent" ref={recentRef}>
                  <button
                    type="button"
                    className="teal-card-icon"
                    aria-label="Past chats"
                    title="Past chats"
                    aria-haspopup="menu"
                    aria-expanded={recentOpen}
                    onClick={() => setRecentOpen(!recentOpen)}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                      <path d="M3 3v5h5M12 7v5l3 2" />
                    </svg>
                  </button>
                  {recentOpen ? (
                    <div className="composer-menu doctor-recent-menu" role="menu">
                      {recent.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          role="menuitem"
                          className={`menu-item${row.id === activeId ? " is-current" : ""}`}
                          onClick={() => void selectChat(row.id)}
                        >
                          <span className="menu-title">{row.title}</span>
                          <span className="menu-meta">{relativeTime(row.updatedAt)}</span>
                        </button>
                      ))}
                      <hr />
                      <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        onClick={() => {
                          setRecentOpen(false);
                          toggleFull(true);
                        }}
                      >
                        See all chats
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          <button
            type="button"
            className="teal-card-toggle"
            onClick={() => toggleFull(!full)}
            aria-label={full ? "Exit full screen" : "Open full screen"}
            title={full ? "Exit full screen (Esc)" : "Full screen"}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {full ? (
                <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
              ) : (
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              )}
            </svg>
            <span>{full ? "Close" : "Expand"}</span>
          </button>
        </div>
      </div>
      <div className="doctor-room-body">
        {full ? (
          <SessionList
            items={threads}
            activeId={activeId}
            onNew={newChat}
            onSelect={(id) => void selectChat(id)}
            onRename={rename}
            onDelete={remove}
            onSearch={search}
          />
        ) : null}
        {full && railOpen ? (
          <button type="button" className="doctor-rail-scrim" aria-label="Hide chats" onClick={() => setRailOpen(false)} />
        ) : null}
        <div className={`doctor-room-main${loading ? " is-loading" : ""}`} aria-busy={loading}>
          <ChannelDoctorThread
            key={open.key}
            initialMessages={open.messages}
            initialPrompt={open.prompt}
            threadId={activeId}
            lab={lab}
            best={best}
            onSaved={onSaved}
            context={context}
          />
        </div>
      </div>
    </section>
  );
}
