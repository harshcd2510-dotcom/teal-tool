import assert from "node:assert/strict";
import test from "node:test";
import { HOME_MODULE_CAP, homeRecommendationsVisibleInModules, pickHomeModules } from "./modules.ts";

test("unsigned Home keeps Channel Doctor and skips setup cards", () => {
  assert.deepEqual(
    pickHomeModules({
      signedIn: false,
      hasChannel: false,
      identityReady: false,
      libraryEmpty: true,
      hasRescue: false,
      hasGroundedInsights: false,
      hasRecentVideos: false,
    }),
    ["channel-doctor"],
  );
});

test("caps secondary Home modules and prefers setup + Rescue", () => {
  const picked = pickHomeModules({
    signedIn: true,
    hasChannel: false,
    identityReady: false,
    libraryEmpty: true,
    hasRescue: true,
    hasGroundedInsights: true,
    hasRecentVideos: true,
    connectOffered: true,
  });
  assert.equal(picked.length, HOME_MODULE_CAP);
  assert.deepEqual(picked, ["connect-youtube", "rescue", "finish-identity", "channel-doctor"]);
});

test("no Connect YouTube card until Connect YouTube is offered", () => {
  const picked = pickHomeModules({
    signedIn: true,
    hasChannel: false,
    identityReady: false,
    libraryEmpty: true,
    hasRescue: false,
    hasGroundedInsights: false,
    hasRecentVideos: false,
  });
  assert.ok(!picked.includes("connect-youtube"));
  assert.deepEqual(picked, ["finish-identity", "channel-doctor", "library-onboarding"]);
});

test("completed setup cards disappear", () => {
  assert.deepEqual(
    pickHomeModules({
      signedIn: true,
      hasChannel: true,
      identityReady: true,
      libraryEmpty: false,
      hasRescue: false,
      hasGroundedInsights: false,
      hasRecentVideos: true,
    }),
    ["channel-doctor", "recent-videos"],
  );
});

test("Home recommendation_shown matches rendered modules, not computed recs", () => {
  const recs = [
    { kind: "craft", title: "craft" },
    { kind: "rescue", title: "rescue" },
    { kind: "packaging_pattern", title: "insight" },
  ];
  const capped = pickHomeModules({
    signedIn: true,
    hasChannel: false,
    identityReady: false,
    libraryEmpty: true,
    hasRescue: true,
    hasGroundedInsights: true,
    hasRecentVideos: true,
  });
  assert.deepEqual(
    homeRecommendationsVisibleInModules(recs, capped).map((rec) => rec.kind),
    ["rescue"],
  );
  assert.deepEqual(
    homeRecommendationsVisibleInModules(recs, ["insights"]).map((rec) => rec.kind),
    ["packaging_pattern"],
  );
  assert.deepEqual(homeRecommendationsVisibleInModules(recs, ["channel-doctor"]), []);
});
