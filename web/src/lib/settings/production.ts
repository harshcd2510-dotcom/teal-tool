export const FILM_COPY_MODES = ["talking", "script", "both"] as const;
export type FilmCopyMode = (typeof FILM_COPY_MODES)[number];
export type FilmModeView = "talking" | "script";

export const FILM_COPY_MODE_LABELS: Record<FilmCopyMode, string> = {
  talking: "Talking points",
  script: "Full script",
  both: "Both",
};

export const PRODUCTION_BOOL_FIELDS = [
  "useFaceOnThumbs",
  "suggestBroll",
  "includePublishSources",
  "extraSeoTags",
] as const;
export type ProductionBoolField = (typeof PRODUCTION_BOOL_FIELDS)[number];

export type ProductionSettings = {
  useFaceOnThumbs: boolean;
  suggestBroll: boolean;
  autoGenerateBroll: false;
  filmCopyMode: FilmCopyMode;
  includePublishSources: boolean;
  extraSeoTags: boolean;
};

export const PRODUCTION_DEFAULTS: ProductionSettings = {
  useFaceOnThumbs: true,
  suggestBroll: true,
  autoGenerateBroll: false,
  filmCopyMode: "script",
  includePublishSources: true,
  extraSeoTags: false,
};

export function isFilmCopyMode(value: string): value is FilmCopyMode {
  return (FILM_COPY_MODES as readonly string[]).includes(value);
}

export function isProductionBoolField(value: string): value is ProductionBoolField {
  return (PRODUCTION_BOOL_FIELDS as readonly string[]).includes(value);
}

/** `both` still first-paints Film Mode on talking points. */
export function filmModeInitialView(mode: FilmCopyMode | string | null | undefined): FilmModeView {
  return mode === "talking" ? "talking" : "script";
}

export function parseProductionPatch(
  field: string,
  value: string,
): Partial<Omit<ProductionSettings, "autoGenerateBroll">> | null {
  if (field === "filmCopyMode") {
    return isFilmCopyMode(value) ? { filmCopyMode: value } : null;
  }
  if (field === "autoGenerateBroll") return null;
  if (!isProductionBoolField(field)) return null;
  if (value !== "true" && value !== "false") return null;
  return { [field]: value === "true" };
}
