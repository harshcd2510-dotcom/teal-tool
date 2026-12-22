import {
  DEFAULT_IDENTITY_SETTINGS,
  DEFAULT_VIDEO_OVERRIDE,
  type IdentityEnabled,
  type IdentityOverrideMode,
  type IdentitySection,
  type IdentitySettings,
  type VideoIdentityOverride,
} from "./types.ts";

export function defaultIdentitySettings(userId: string): IdentitySettings {
  return { userId, ...DEFAULT_IDENTITY_SETTINGS, updatedAt: null };
}

export function defaultVideoOverride(videoId: string): VideoIdentityOverride {
  return { videoId, ...DEFAULT_VIDEO_OVERRIDE };
}

function sectionOn(settings: IdentitySettings, section: Exclude<IdentitySection, "global">): boolean {
  if (section === "creator") return settings.creatorOn;
  if (section === "channel") return settings.channelOn;
  if (section === "thumb") return settings.thumbOn;
  if (section === "script") return settings.scriptOn;
  return settings.voiceOn;
}

function overrideOf(override: VideoIdentityOverride | null | undefined, section: IdentitySection): IdentityOverrideMode {
  if (!override) return "inherit";
  return override[section];
}

/**
 * A globally OFF section may still be force-on for one Video.
 * force_off always wins for that section.
 */
export function resolveSectionOn(
  settings: IdentitySettings,
  override: VideoIdentityOverride | null | undefined,
  section: IdentitySection,
): boolean {
  const mode = overrideOf(override, section);
  if (mode === "force_on") return true;
  if (mode === "force_off") return false;
  if (section === "global") return settings.globalOn;
  if (!resolveSectionOn(settings, override, "global")) return false;
  return sectionOn(settings, section);
}

export function resolveIdentityEnabled(
  settings: IdentitySettings,
  override?: VideoIdentityOverride | null,
): IdentityEnabled {
  return {
    global: resolveSectionOn(settings, override, "global"),
    creator: resolveSectionOn(settings, override, "creator"),
    channel: resolveSectionOn(settings, override, "channel"),
    thumb: resolveSectionOn(settings, override, "thumb"),
    script: resolveSectionOn(settings, override, "script"),
    voice: resolveSectionOn(settings, override, "voice"),
  };
}

export function faceUsageAllows(value: unknown, fallback = true): boolean {
  if (value == null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const text = String(value).trim().toLowerCase();
  if (["off", "false", "no", "none", "graphic-only", "graphic_only", "graphic only"].includes(text)) {
    return false;
  }
  if (["on", "true", "yes", "face", "face-on", "face_on"].includes(text)) return true;
  return fallback;
}
