"use client";

import { useRef, useState, type ReactNode } from "react";
import type { BestOffer } from "@/lib/llm/route-table";
import { BestMenuItem } from "@/components/best-toggle";
import { PlusIcon, useMenuDismiss } from "@/components/composer-parts";
import { ChannelContextMenuRow, ChannelContextPanel, type ChannelContext } from "@/components/context-chip";

/**
 * The composer's + menu for Channel Doctor and Ask Teal: attachments, the
 * channels Teal reads and Best all live here, so the bar stays a text box and a send button.
 */
export function PlusMenu({
  id,
  items,
  context,
  best,
  bestOn,
  onBest,
}: {
  id: string;
  /** Rows before the channel picker (Upload files, …). `close` shuts the menu. */
  items?: (close: () => void) => ReactNode;
  context?: ChannelContext | null;
  best?: BestOffer | null;
  bestOn?: boolean;
  onBest?: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"main" | "channels">("main");
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useMenuDismiss(ref, open, close);
  const extra = items?.(close);
  const hasBest = Boolean(best && best.state !== "unavailable" && onBest);
  if (!extra && !context && !hasBest) return null;
  return (
    <div className="composer-menu-wrap" ref={ref}>
      <button
        type="button"
        className="icon-btn"
        aria-label="Add context"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          setView("main");
        }}
      >
        <PlusIcon />
      </button>
      <div id={id} className="composer-menu" role="menu" hidden={!open}>
        <div hidden={view !== "main"}>
          {extra}
          {context ? <ChannelContextMenuRow context={context} onOpen={() => setView("channels")} /> : null}
          {hasBest ? (
            <>
              {extra || context ? <hr /> : null}
              <BestMenuItem offer={best} on={Boolean(bestOn)} onChange={onBest!} />
            </>
          ) : null}
        </div>
        {context && view === "channels" ? (
          <ChannelContextPanel context={context} onBack={() => setView("main")} onDone={close} />
        ) : null}
      </div>
    </div>
  );
}
