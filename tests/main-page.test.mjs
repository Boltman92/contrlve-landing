// Checks the prerendered HTML that `astro build` ships, so run it after a build
// (`npm test` does both).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const CLIENT_DIR = new URL("../dist/client/", import.meta.url);
const mainPage = readFileSync(new URL("index.html", CLIENT_DIR), "utf8");

/** Anchors in the page as { href, attrs, text }, with tags stripped from the text. */
function anchors(html) {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(
    ([, attrs, inner]) => ({
      href: attrs.match(/(?:^|\s)href=["']([^"']*)["']/)?.[1] ?? null,
      attrs,
      text: inner.replace(/<[^>]*>/g, "").trim(),
    }),
  );
}

/** The anchor whose href matches (a string is compared exactly) and whose text is `text`. */
function findLink(html, href, text) {
  return anchors(html).find(
    (link) =>
      link.href !== null &&
      (href instanceof RegExp ? href.test(link.href) : link.href === href) &&
      link.text === text,
  );
}

test("main page links to the app page with the download label", () => {
  assert.ok(
    findLink(mainPage, "/app", "Завантажити гру"),
    'no "Завантажити гру" link to /app on the main page',
  );
});

test("app link opens in the same tab", () => {
  const link = findLink(mainPage, "/app", "Завантажити гру");
  assert.ok(link, 'no "Завантажити гру" link to /app on the main page');
  assert.doesNotMatch(link.attrs, /\btarget=["']_blank["']/);
});

test("the app page the link points to is built", () => {
  assert.ok(
    existsSync(new URL("app/index.html", CLIENT_DIR)),
    "/app is missing from the build, so the link would 404",
  );
});

test("main page keeps its watch and events links", () => {
  assert.ok(
    findLink(mainPage, /^https:\/\/www\.youtube\.com\/playlist\?list=/, "Дивитись"),
    'no "Дивитись" link to the YouTube playlist on the main page',
  );
  assert.ok(
    findLink(mainPage, "/events", "Події"),
    'no "Події" link to /events on the main page',
  );
});
