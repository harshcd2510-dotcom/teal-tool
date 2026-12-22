"use client";

import { useState, useTransition } from "react";
import { saveVideoIdentityOverrideAction } from "@/app/identity/actions";
import type { IdentityOverrideMode, IdentitySection } from "@/lib/identity";

const SECTIONS: Array<{ section: IdentitySection; label: string }> = [
  { section: "global", label: "Identity" },
  { section: "creator", label: "Face" },
  { section: "channel", label: "Channel" },
  { section: "thumb", label: "Thumbnail" },
  { section: "script", label: "Script" },
  { section: "voice", label: "Voice" },
];

export function IdentityOverrideControls({
  videoId,
  override,
}: {
  videoId: string;
  override: Record<IdentitySection, IdentityOverrideMode>;
}) {
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState(override);
  const [error, setError] = useState<string | null>(null);

  function change(section: IdentitySection, mode: IdentityOverrideMode) {
    const previous = state[section];
    setState((current) => ({ ...current, [section]: mode }));
    startTransition(async () => {
      const result = await saveVideoIdentityOverrideAction({ videoId, section, mode });
      if (result.error) {
        setState((current) => ({ ...current, [section]: previous }));
        setError(result.error);
        return;
      }
      setError(null);
    });
  }

  const modes: Array<[IdentityOverrideMode, string]> = [
    ["inherit", "Default"],
    ["force_on", "On"],
    ["force_off", "Off"],
  ];
  return (
    <div className={`override${pending ? " opacity-80" : ""}`}>
      <p className="override-title">For this Video</p>
      {SECTIONS.map((item) => (
        <div key={item.section} className="override-row">
          <span>{item.label}</span>
          <div className="segmented-pills is-sm" role="group" aria-label={`${item.label} Identity for this Video`}>
            {modes.map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={state[item.section] === mode}
                onClick={() => change(item.section, mode)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {error ? <p className="text-xs text-[var(--accent-red)]">{error}</p> : null}
    </div>
  );
}
