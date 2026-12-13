// Checks the sitemap `astro build` ships, so run it after a build (`npm test`
// does both). Short links, /admin and /go must never be listed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const CLIENT_DIR = new URL("../dist/client/", import.meta.url);
const sitemap = readFileSync(new URL("sitemap-0.xml", CLIENT_DIR), "utf8");
const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
  ([, loc]) => new URL(loc).pathname,
);

test("the sitemap lists the public pages", () => {
  assert.ok(paths.includes("/"), "missing /");
  assert.ok(paths.includes("/events/"), "missing /events/");
});

test("the sitemap has no admin, go or short-link paths", () => {
  for (const path of paths) {
    assert.doesNotMatch(path, /^\/(admin|go)(\/|$)/, path);
  }
  // Short links are single-segment codes; the only single-segment pages that
  // belong here are the known public ones.
  const known = new Set(["app", "events"]);
  for (const path of paths) {
    const segments = path.split("/").filter(Boolean);
    if (segments.length === 1) assert.ok(known.has(segments[0]), `unexpected ${path}`);
  }
});
