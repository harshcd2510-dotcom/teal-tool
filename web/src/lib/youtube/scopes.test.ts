import assert from "node:assert/strict";
import test from "node:test";
import {
  hasCaptionsScope,
  hasYouTubeGrant,
  OAUTH_V1_SCOPES,
  SIGN_IN_SCOPES,
  YOUTUBE_CONNECT_SCOPES,
  SIGN_IN_AUTH_PARAMS,
  CONNECT_YOUTUBE_AUTH_PARAMS,
  YOUTUBE_FORCE_SSL,
  YOUTUBE_READONLY,
  YT_ANALYTICS_READONLY,
} from "./scopes.ts";

test("OAUTH_V1_SCOPES excludes force-ssl captions scope", () => {
  assert.equal(OAUTH_V1_SCOPES.includes(YOUTUBE_FORCE_SSL), false);
  assert.match(OAUTH_V1_SCOPES, /youtube\.readonly/);
  assert.match(OAUTH_V1_SCOPES, /yt-analytics\.readonly/);
});

test("hasCaptionsScope requires youtube.force-ssl", () => {
  assert.equal(hasCaptionsScope(OAUTH_V1_SCOPES.split(" ")), false);
  assert.equal(hasCaptionsScope([...OAUTH_V1_SCOPES.split(" "), YOUTUBE_FORCE_SSL]), true);
});

test("SIGN_IN_SCOPES asks only for basic profile", () => {
  assert.deepEqual(SIGN_IN_SCOPES.split(" ").sort(), ["email", "openid", "profile"]);
});

test("YOUTUBE_CONNECT_SCOPES adds YouTube read and analytics to sign-in", () => {
  const scopes = YOUTUBE_CONNECT_SCOPES.split(" ");
  for (const scope of SIGN_IN_SCOPES.split(" ")) assert.ok(scopes.includes(scope));
  assert.ok(scopes.includes(YOUTUBE_READONLY));
  assert.ok(scopes.includes(YT_ANALYTICS_READONLY));
  assert.equal(scopes.includes(YOUTUBE_FORCE_SSL), false);
});

test("hasYouTubeGrant reads the scope Google stored on the account", () => {
  const stored =
    "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/youtube.readonly openid https://www.googleapis.com/auth/yt-analytics.readonly";
  assert.equal(hasYouTubeGrant(stored), true);
  assert.equal(
    hasYouTubeGrant("https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile openid"),
    false,
  );
  assert.equal(hasYouTubeGrant(""), false);
  // Accounts linked before the split always had the YouTube grant; Auth.js may not have stored scope.
  assert.equal(hasYouTubeGrant(null), true);
  assert.equal(hasYouTubeGrant(undefined), true);
});

test("sign-in keeps earlier grants and Connect YouTube asks for a refresh token", () => {
  assert.equal(SIGN_IN_AUTH_PARAMS.scope, SIGN_IN_SCOPES);
  assert.equal(SIGN_IN_AUTH_PARAMS.include_granted_scopes, "true");
  assert.equal("prompt" in SIGN_IN_AUTH_PARAMS, false);
  assert.equal(CONNECT_YOUTUBE_AUTH_PARAMS.scope, YOUTUBE_CONNECT_SCOPES);
  assert.equal(CONNECT_YOUTUBE_AUTH_PARAMS.include_granted_scopes, "true");
  assert.equal(CONNECT_YOUTUBE_AUTH_PARAMS.access_type, "offline");
  assert.equal(CONNECT_YOUTUBE_AUTH_PARAMS.prompt, "consent");
});
