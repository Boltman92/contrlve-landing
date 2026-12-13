// The permission rule behind every guarded /admin action. Pure, so it imports
// the TypeScript source directly (Node strips the types).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, can, requiredAction } from "../src/lib/permissions.ts";

// Written out by hand from the spec, one literal row per action, so the table
// disagrees with the code the moment either one drifts.
const MANAGER_MAY = {
  "links.view": true,
  "links.create": true,
  "links.edit": false,
  "links.delete": false,
  "presets.view": true,
  "presets.create": true,
  "presets.edit": false,
  "presets.delete": false,
  "linkStats.view": true,
  "stats.view": false,
  "events.manage": false,
  "admin.full": false,
};

test("every action is covered by the table below", () => {
  assert.deepEqual([...ACTIONS].sort(), Object.keys(MANAGER_MAY).sort());
});

test("an admin may do everything", () => {
  for (const action of ACTIONS) {
    assert.equal(can("admin", action), true, `admin / ${action}`);
  }
});

test("a manager may only view, and create links and presets", () => {
  for (const [action, allowed] of Object.entries(MANAGER_MAY)) {
    assert.equal(can("manager", action), allowed, `manager / ${action}`);
  }
});

test("no session may do anything", () => {
  for (const action of ACTIONS) {
    assert.equal(can(null, action), false, `none / ${action}`);
  }
});

test("link and preset pages map to the action that guards them", () => {
  const cases = [
    ["GET", "/admin/links", "links.view"],
    ["GET", "/admin/links/", "links.view"],
    ["GET", "/admin/links/new", "links.create"],
    ["POST", "/admin/links/new", "links.create"],
    ["GET", "/admin/link/k3f9x2", "linkStats.view"],
    ["GET", "/admin/link/k3f9x2/created", "linkStats.view"],
    ["GET", "/admin/link/k3f9x2/edit", "links.edit"],
    ["POST", "/admin/link/k3f9x2/edit", "links.edit"],
    ["POST", "/admin/link/k3f9x2/delete", "links.delete"],
    ["GET", "/admin/presets", "presets.view"],
    ["POST", "/admin/presets", "presets.create"],
    ["GET", "/admin/presets/4/edit", "presets.edit"],
    ["POST", "/admin/presets/4/edit", "presets.edit"],
    ["POST", "/admin/presets/4/delete", "presets.delete"],
  ];
  for (const [method, path, action] of cases) {
    assert.equal(requiredAction(path, method), action, `${method} ${path}`);
  }
});

test("a link whose code looks like an action word is still just a link", () => {
  assert.equal(requiredAction("/admin/link/edit", "GET"), "linkStats.view");
  assert.equal(requiredAction("/admin/link/delete", "GET"), "linkStats.view");
  assert.equal(requiredAction("/admin/link/new/edit", "POST"), "links.edit");
});

test("the existing event pages stay admin-only", () => {
  assert.equal(requiredAction("/admin/stats", "GET"), "stats.view");
  assert.equal(requiredAction("/admin/stats.csv", "GET"), "stats.view");
  assert.equal(requiredAction("/admin/events", "GET"), "events.manage");
  assert.equal(requiredAction("/admin/events", "POST"), "events.manage");
});

test("logout needs a session but no particular permission", () => {
  assert.equal(requiredAction("/admin/logout", "GET"), null);
});

test("anything unlisted under /admin is admin-only", () => {
  for (const path of ["/admin", "/admin/", "/admin/whatever", "/admin/links/x/y/z"]) {
    assert.equal(requiredAction(path, "GET"), "admin.full", path);
  }
});

test("a manager is refused on every admin-only page", () => {
  for (const path of ["/admin/stats", "/admin/stats.csv", "/admin/events", "/admin/other"]) {
    const action = requiredAction(path, "GET");
    assert.equal(action !== null && can("manager", action), false, path);
  }
});
