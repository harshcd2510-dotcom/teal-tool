export { IDENTITY_KINDS, type IdentityKind } from "./kinds.ts";
export {
  IDENTITY_CARDS,
  IDENTITY_PROVENANCES,
  IDENTITY_OVERRIDE_MODES,
  IDENTITY_SECTIONS,
  DEFAULT_IDENTITY_SETTINGS,
  DEFAULT_VIDEO_OVERRIDE,
  isIdentityCard,
  isIdentityProvenance,
  isIdentityOverrideMode,
  isIdentitySection,
  parseIdentityOn,
  type IdentityCard,
  type IdentityProvenance,
  type IdentityOverrideMode,
  type IdentitySection,
  type IdentityFieldValue,
  type IdentitySettings,
  type IdentityFieldRecord,
  type VideoIdentityOverride,
  type IdentityEnabled,
  type IdentityFieldClaim,
} from "./types.ts";
export {
  CHANNEL_FIELDS,
  THUMB_FIELDS,
  SCRIPT_FIELDS,
  VOICE_PROFILE_FIELDS,
  FIELDS_BY_CARD,
  FACE_USAGE_KEY,
  STYLE_REFERENCES_KEY,
  isAllowedYoutubeSeedKey,
  isForbiddenIdentityMetricKey,
  fieldDef,
  provenanceLabel,
  type IdentityFieldDef,
} from "./catalog.ts";
export {
  encodeStyleReference,
  encodedStyleReferences,
  formatStyleReferencesNote,
  isStyleReferencesKey,
  mergeStyleReferences,
  parseStyleReferences,
  removeStyleReference,
  youtubeThumbUrl,
  type ThumbnailStyleReference,
  type ThumbnailStyleSource,
} from "./style-references.ts";
export {
  defaultIdentitySettings,
  defaultVideoOverride,
  resolveSectionOn,
  resolveIdentityEnabled,
  faceUsageAllows,
} from "./resolve.ts";
export {
  assembleIdentityInput,
  emptyIdentityInput,
  identityCardsNote,
  formatIdentityValue,
  type IdentityRefInput,
} from "./assemble.ts";
export {
  applyLessonToIdentity,
  applyChoiceReadToIdentity,
  IdentityLessonWriteError,
} from "./lessons-guard.ts";
