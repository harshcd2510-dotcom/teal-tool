"use client";

import type { BestOffer } from "@/lib/llm/route-table";
import { MenuText } from "@/components/composer-parts";
import { MENU_HINTS } from "@/lib/help/copy";

export const BEST_NO_CREDITS = "No credits left";

/** The credit mark: a small gem, used instead of the word "credits". */
export function CreditIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      className="credit-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      role="img"
      aria-label="credits"
    >
      <path d="M6 3h12l4 6-10 12L2 9z" fill="currentColor" fillOpacity="0.18" />
      <path d="M2 9h20M9 3l3 18M15 3l-3 18" strokeWidth="1.4" />
    </svg>
  );
}

/** "◆ 15": the price with the credit mark. */
export function CreditPrice({ price }: { price: number }) {
  return (
    <span className="credit-price">
      <CreditIcon />
      {price}
    </span>
  );
}

/**
 * Best mode, inside the + menu: a switch row with the price as a gem and a
 * number. No model names. Hidden when no Best model is configured; disabled when the balance
 * can't cover it.
 */
export function BestMenuItem({
  offer,
  on,
  onChange,
}: {
  offer: BestOffer | null | undefined;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  if (!offer || offer.state === "unavailable") return null;
  const ready = offer.state === "ready";
  const pressed = ready && on;
  return (
    <>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={pressed}
        className="menu-item best-item"
        disabled={!ready}
        onClick={() => onChange(!on)}
      >
        <BestSpark /> <MenuText label="Best" hint={MENU_HINTS.best} />
        <span className="menu-meta">{ready ? <CreditPrice price={offer.price} /> : BEST_NO_CREDITS}</span>
        <span className="switch" aria-hidden="true" />
      </button>
      {pressed ? (
        <>
          <input type="hidden" name="best" value="1" />
          {/* The price the creator saw; a Produce never holds more than this. */}
          <input type="hidden" name="bestPrice" value={offer.price} />
        </>
      ) : null}
    </>
  );
}

/** Shown in the bar only while Best is on, so the creator sees what they will spend. */
export function BestChip({ offer, on, onChange }: { offer: BestOffer | null | undefined; on: boolean; onChange: (on: boolean) => void }) {
  if (!offer || offer.state !== "ready" || !on) return null;
  return (
    <span className="chip chip-best">
      <span>
        <BestSpark /> Best · <CreditPrice price={offer.price} />
      </span>
      <button type="button" aria-label="Turn Best off" onClick={() => onChange(false)}>
        ×
      </button>
    </span>
  );
}

function BestSpark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" />
    </svg>
  );
}
