"use client";

import { useState, useTransition } from "react";
import { updateProductionDefault } from "@/app/settings/actions";
import {
  FILM_COPY_MODE_LABELS,
  FILM_COPY_MODES,
  type FilmCopyMode,
  type ProductionBoolField,
} from "@/lib/settings/production";

type Props = {
  useFaceOnThumbs: boolean;
  suggestBroll: boolean;
  filmCopyMode: FilmCopyMode;
  includePublishSources: boolean;
  extraSeoTags: boolean;
};

function Row({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="set-row">
      <span className="set-label">
        {label}
        {hint ? <small>{hint}</small> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className="switch-btn"
        onClick={() => onChange(!checked)}
      >
        <span className="switch" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ProductionDefaults(props: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(props);

  function saveBool(field: ProductionBoolField, value: boolean) {
    setDraft((current) => ({ ...current, [field]: value }));
    const formData = new FormData();
    formData.set("field", field);
    formData.set("value", value ? "true" : "false");
    startTransition(async () => {
      const result = await updateProductionDefault(formData);
      if (result.error) {
        setDraft((current) => ({ ...current, [field]: !value }));
        setError(result.error);
        return;
      }
      setError(null);
    });
  }

  function saveCopyMode(value: FilmCopyMode) {
    const previous = draft.filmCopyMode;
    setDraft((current) => ({ ...current, filmCopyMode: value }));
    const formData = new FormData();
    formData.set("field", "filmCopyMode");
    formData.set("value", value);
    startTransition(async () => {
      const result = await updateProductionDefault(formData);
      if (result.error) {
        setDraft((current) => ({ ...current, filmCopyMode: previous }));
        setError(result.error);
        return;
      }
      setError(null);
    });
  }

  return (
    <div className={pending ? "opacity-80" : undefined}>
      <Row
        label="Put my face on thumbnails"
        hint="Off: graphic-only"
        checked={draft.useFaceOnThumbs}
        onChange={(value) => saveBool("useFaceOnThumbs", value)}
      />
      <Row
        label="Suggest B-roll moments"
        checked={draft.suggestBroll}
        onChange={(value) => saveBool("suggestBroll", value)}
      />
      <div className="set-row">
        <span className="set-label">Film Mode opens on</span>
        <div className="segmented-pills" role="group" aria-label="Film Mode opens on">
          {FILM_COPY_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={draft.filmCopyMode === mode}
              onClick={() => saveCopyMode(mode)}
            >
              {FILM_COPY_MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>
      <Row
        label="Description, chapters and sources in Kit"
        checked={draft.includePublishSources}
        onChange={(value) => saveBool("includePublishSources", value)}
      />
      <Row
        label="Extra SEO tags"
        checked={draft.extraSeoTags}
        onChange={(value) => saveBool("extraSeoTags", value)}
      />
      {error ? <p className="text-xs text-[var(--accent-red)]">{error}</p> : null}
    </div>
  );
}
