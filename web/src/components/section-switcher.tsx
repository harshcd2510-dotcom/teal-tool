"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
export function SectionSwitcher({
  label,
  sections,
  variant = "tabs",
  hashSync = false,
}: {
  label: string;
  variant?: "tabs" | "pills";
  /** Open the section named by the URL hash (#id), e.g. from a summary card. */
  hashSync?: boolean;
  sections: { id: string; label: string; content: ReactNode }[];
}) {
  const [active, setActive] = useState(sections[0].id);
  const prefix = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hashSync) return;
    const ids = sections.map((section) => section.id);
    const sync = (scroll: boolean) => {
      const id = window.location.hash.slice(1);
      if (!ids.includes(id)) return;
      setActive(id);
      if (scroll) rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    sync(false);
    const onHash = () => sync(true);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashSync]);
  return (
    <div ref={rootRef} className={`${variant === "pills" ? "space-y-6" : "space-y-8"} scroll-mt-6`}>
      <div role="tablist" aria-label={label} className={variant === "pills" ? "segmented-pills" : "section-tabs"}>
        {sections.map((section, index) => (
          <button
            key={section.id}
            id={`${prefix}-${section.id}-tab`}
            type="button"
            role="tab"
            aria-selected={active === section.id}
            aria-controls={`${prefix}-${section.id}`}
            tabIndex={active === section.id ? 0 : -1}
            onClick={() => setActive(section.id)}
            onKeyDown={(e) => {
              const delta =
                e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (delta) {
                e.preventDefault();
                const next =
                  sections[(index + delta + sections.length) % sections.length];
                setActive(next.id);
                document.getElementById(`${prefix}-${next.id}-tab`)?.focus();
              }
            }}
          >
            {section.label}
          </button>
        ))}
      </div>
      {sections.map((section) => (
        <div
          key={section.id}
          id={`${prefix}-${section.id}`}
          role="tabpanel"
          aria-labelledby={`${prefix}-${section.id}-tab`}
          hidden={section.id !== active}
        >
          {section.content}
        </div>
      ))}
    </div>
  );
}
