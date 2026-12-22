export const IDENTITY_CARDS = [
  "creator",
  "channel",
  "creative_thumb",
  "creative_script",
  "creative_voice",
] as const;
export type IdentityCard = (typeof IDENTITY_CARDS)[number];

export const IDENTITY_PROVENANCES = ["creator_set", "youtube_derived", "teal_derived"] as const;
export type IdentityProvenance = (typeof IDENTITY_PROVENANCES)[number];

export const IDENTITY_OVERRIDE_MODES = ["inherit", "force_off", "force_on"] as const;
export type IdentityOverrideMode = (typeof IDENTITY_OVERRIDE_MODES)[number];

export const IDENTITY_SECTIONS = [
  "global",
  "creator",
  "channel",
  "thumb",
  "script",
  "voice",
] as const;
export type IdentitySection = (typeof IDENTITY_SECTIONS)[number];

export type IdentityFieldValue = string | string[] | boolean | number | null;

export type IdentitySettings = {
  userId: string;
  globalOn: boolean;
  creatorOn: boolean;
  channelOn: boolean;
  thumbOn: boolean;
  scriptOn: boolean;
  voiceOn: boolean;
  updatedAt: Date | null;
};

export type IdentityFieldRecord = {
  id: string;
  userId: string;
  card: IdentityCard;
  key: string;
  value: IdentityFieldValue;
  provenance: IdentityProvenance;
  locked: boolean;
  updatedAt: Date;
};

export type VideoIdentityOverride = {
  videoId: string;
  global: IdentityOverrideMode;
  creator: IdentityOverrideMode;
  channel: IdentityOverrideMode;
  thumb: IdentityOverrideMode;
  script: IdentityOverrideMode;
  voice: IdentityOverrideMode;
};

export type IdentityEnabled = {
  global: boolean;
  creator: boolean;
  channel: boolean;
  thumb: boolean;
  script: boolean;
  voice: boolean;
};

export type IdentityFieldClaim = {
  card: IdentityCard;
  key: string;
  value: IdentityFieldValue;
  provenance: IdentityProvenance;
  locked: boolean;
};

export const DEFAULT_IDENTITY_SETTINGS: Omit<IdentitySettings, "userId" | "updatedAt"> = {
  globalOn: true,
  creatorOn: true,
  channelOn: true,
  thumbOn: true,
  scriptOn: true,
  voiceOn: true,
};

export const DEFAULT_VIDEO_OVERRIDE: Omit<VideoIdentityOverride, "videoId"> = {
  global: "inherit",
  creator: "inherit",
  channel: "inherit",
  thumb: "inherit",
  script: "inherit",
  voice: "inherit",
};

export function isIdentityCard(value: string): value is IdentityCard {
  return (IDENTITY_CARDS as readonly string[]).includes(value);
}

export function isIdentityProvenance(value: string): value is IdentityProvenance {
  return (IDENTITY_PROVENANCES as readonly string[]).includes(value);
}

export function isIdentityOverrideMode(value: string): value is IdentityOverrideMode {
  return (IDENTITY_OVERRIDE_MODES as readonly string[]).includes(value);
}

export function isIdentitySection(value: string): value is IdentitySection {
  return (IDENTITY_SECTIONS as readonly string[]).includes(value);
}

export function parseIdentityOn(value: unknown): boolean {
  if (value === false || value === "false" || value === "off" || value === "0") return false;
  return true;
}
