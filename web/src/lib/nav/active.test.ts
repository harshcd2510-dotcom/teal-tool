import assert from "node:assert/strict";
import test from "node:test";
import { isRescuePath, navItemIsActive } from "./active.ts";

test("Rescue routes are contextual and never highlight My Work", () => {
  assert.equal(isRescuePath("/rescue"), true);
  assert.equal(isRescuePath("/rescue?from=home"), true);
  assert.equal(navItemIsActive("work", { current: "work", pathname: "/rescue" }), false);
  assert.equal(navItemIsActive("home", { current: "home", pathname: "/rescue" }), false);
  assert.equal(navItemIsActive("analytics", { current: "analytics", pathname: "/rescue" }), false);
});

test("My Work covers /work and every Video workspace", () => {
  assert.equal(navItemIsActive("work", { current: "work", pathname: "/videos/abc" }), true);
  assert.equal(navItemIsActive("home", { current: "work", pathname: "/videos/abc" }), false);
  assert.equal(navItemIsActive("work", { pathname: "/work" }), true);
  assert.equal(navItemIsActive("work", { pathname: "/videos/abc" }), true);
  assert.equal(navItemIsActive("work", { pathname: "/analytics" }), false);
});

test("Library and Account are first-class destinations", () => {
  assert.equal(navItemIsActive("library", { pathname: "/library" }), true);
  assert.equal(navItemIsActive("account", { pathname: "/account" }), true);
  assert.equal(navItemIsActive("work", { pathname: "/library" }), false);
  assert.equal(navItemIsActive("settings", { pathname: "/account" }), false);
});
