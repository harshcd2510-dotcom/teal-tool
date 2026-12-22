export const HOME_MODULE_CAP = 4;

export type HomeModuleId =
  | "connect-youtube"
  | "rescue"
  | "finish-identity"
  | "channel-doctor"
  | "recent-videos"
  | "library-onboarding"
  | "insights";

/** Lower number = more important. Setup cards beat ambient modules. */
const PRIORITY: Record<HomeModuleId, number> = {
  "connect-youtube": 10,
  rescue: 20,
  "finish-identity": 30,
  "channel-doctor": 40,
  "recent-videos": 50,
  "library-onboarding": 60,
  insights: 70,
};

export function pickHomeModules(input: {
  signedIn: boolean;
  hasChannel: boolean;
  identityReady: boolean;
  libraryEmpty: boolean;
  hasRescue: boolean;
  hasGroundedInsights: boolean;
  hasRecentVideos: boolean;
  /** Connect YouTube is offered (off until Google OAuth verification; `youtubeConnectOffered()`). */
  connectOffered?: boolean;
}): HomeModuleId[] {
  const candidates: HomeModuleId[] = [];
  if (input.signedIn && !input.hasChannel && input.connectOffered) candidates.push("connect-youtube");
  if (input.hasRescue) candidates.push("rescue");
  if (input.signedIn && !input.identityReady) candidates.push("finish-identity");
  candidates.push("channel-doctor");
  if (input.hasRecentVideos) candidates.push("recent-videos");
  if (input.signedIn && input.libraryEmpty) candidates.push("library-onboarding");
  if (input.hasGroundedInsights) candidates.push("insights");
  return candidates.sort((a, b) => PRIORITY[a] - PRIORITY[b]).slice(0, HOME_MODULE_CAP);
}

/** Home `recommendation_shown` must match what the desk actually renders. */
export function homeRecommendationsVisibleInModules<T extends { kind: string }>(
  recs: readonly T[],
  modules: readonly HomeModuleId[],
): T[] {
  const rescueOn = modules.includes("rescue");
  const insightsOn = modules.includes("insights");
  return recs.filter((rec) => {
    if (rec.kind === "rescue") return rescueOn;
    if (rec.kind === "craft") return false;
    return insightsOn;
  });
}
