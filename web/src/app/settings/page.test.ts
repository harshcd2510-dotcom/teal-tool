import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const settingsPage = readFileSync(fileURLToPath(new URL("./page.tsx", import.meta.url)), "utf8");
const appNav = readFileSync(
  fileURLToPath(new URL("../../components/app-nav.tsx", import.meta.url)),
  "utf8",
);
const identityPage = readFileSync(
  fileURLToPath(new URL("../identity/page.tsx", import.meta.url)),
  "utf8",
);

test("Settings does not duplicate Identity; sidebar and /identity remain", () => {
  assert.doesNotMatch(settingsPage, /href=["']\/identity["']/);
  assert.doesNotMatch(settingsPage, /Open Identity/);
  assert.doesNotMatch(settingsPage, />\s*Identity\s*</);
  assert.match(appNav, /href: "\/identity"/);
  assert.match(appNav, /label: "Identity"/);
  assert.match(identityPage, /AppNav current="identity"/);
});

test("Settings shows Usage for signed-in creators", () => {
  assert.match(settingsPage, /<UsageOverview\b/);
  assert.match(settingsPage, /usageView\(userId\)/);
});


test("Settings carries the best-thumbnail switch next to Usage", () => {
  assert.match(settingsPage, /bestThumb=\{/);
  const overview = readFileSync(fileURLToPath(new URL("../../components/usage-overview.tsx", import.meta.url)), "utf8");
  assert.match(overview, /action=\{setBestThumbDefault\}/);
  assert.match(overview, /role="switch"/);
});

test("Account offers Delete account to signed-in creators", () => {
  const accountPage = readFileSync(fileURLToPath(new URL("../account/page.tsx", import.meta.url)), "utf8");
  assert.match(accountPage, /<DeleteAccountForm \/>/);
  const form = readFileSync(fileURLToPath(new URL("../../components/delete-account-form.tsx", import.meta.url)), "utf8");
  assert.match(form, /deleteAccountAction/);
  assert.match(form, /disabled=\{!ready \|\| pending\}/);
});
