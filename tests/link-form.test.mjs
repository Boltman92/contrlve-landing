// The pure half of /admin/links: UTM merging, destination and code checks,
// random codes and form parsing. Imports the TypeScript source directly
// (Node strips the types), so it does not need a build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import {
  CODE_ALPHABET,
  RANDOM_CODE_LENGTH,
  RESERVED_CODES,
  buildFinalUrl,
  generateCode,
  isCodeShape,
  isDestinationUrl,
  normalizeCode,
  parseLinkForm,
  parsePresetForm,
  previewFinalUrl,
  secureRandom,
} from "../src/lib/link-form.ts";

const NO_UTM = { source: "", medium: "", campaign: "", term: "", content: "" };
const utm = (fields) => ({ ...NO_UTM, ...fields });

/** The final URL's query as a plain object, so assertions don't depend on order. */
const query = (url) => Object.fromEntries(new URL(url).searchParams);

// --- UTM merge -------------------------------------------------------------

test("UTM values are added to a bare destination", () => {
  const result = buildFinalUrl(
    "https://tickets.example.com/show",
    utm({ source: "instagram", medium: "story", campaign: "lviv-2026" }),
    {},
  );
  assert.equal(
    result,
    "https://tickets.example.com/show?utm_source=instagram&utm_medium=story&utm_campaign=lviv-2026",
  );
});

test("all five UTM fields are used", () => {
  const result = buildFinalUrl(
    "https://example.com/",
    utm({ source: "a", medium: "b", campaign: "c", term: "d", content: "e" }),
    {},
  );
  assert.deepEqual(query(result), {
    utm_source: "a",
    utm_medium: "b",
    utm_campaign: "c",
    utm_term: "d",
    utm_content: "e",
  });
});

test("parameters already in the destination are kept", () => {
  const result = buildFinalUrl(
    "https://example.com/buy?event=42&lang=uk",
    utm({ source: "telegram" }),
    {},
  );
  assert.deepEqual(query(result), {
    event: "42",
    lang: "uk",
    utm_source: "telegram",
  });
});

test("a clashing utm key replaces the one in the destination", () => {
  const result = buildFinalUrl(
    "https://example.com/buy?utm_source=old&utm_medium=keep&x=1",
    utm({ source: "new" }),
    {},
  );
  assert.deepEqual(query(result), {
    utm_source: "new",
    utm_medium: "keep",
    x: "1",
  });
  assert.equal(new URL(result).searchParams.getAll("utm_source").length, 1);
});

test("empty fields are skipped, and do not wipe what the destination has", () => {
  const result = buildFinalUrl(
    "https://example.com/?utm_campaign=from-url",
    utm({ source: "", medium: "social", campaign: "" }),
    { ref: "", promo: "" },
  );
  assert.deepEqual(query(result), {
    utm_campaign: "from-url",
    utm_medium: "social",
  });
});

test("extra parameters are added, and replace a clashing key in the destination", () => {
  const result = buildFinalUrl(
    "https://example.com/?ref=old&keep=1",
    utm({ source: "poster" }),
    { ref: "partner-7", promo: "SPRING" },
  );
  assert.deepEqual(query(result), {
    ref: "partner-7",
    keep: "1",
    promo: "SPRING",
    utm_source: "poster",
  });
});

test("the fragment is kept", () => {
  const result = buildFinalUrl(
    "https://example.com/page?a=1#tickets",
    utm({ source: "x" }),
    {},
  );
  assert.equal(new URL(result).hash, "#tickets");
  assert.deepEqual(query(result), { a: "1", utm_source: "x" });
});

test("a destination with nothing to add comes back as the same address", () => {
  assert.equal(
    buildFinalUrl("https://example.com/a/b?x=1#top", NO_UTM, {}),
    "https://example.com/a/b?x=1#top",
  );
});

test("odd characters are encoded and survive a round trip", () => {
  const result = buildFinalUrl(
    "https://example.com/",
    utm({ campaign: "літо 2026 & more" }),
    { "promo": "a=b#c" },
  );
  assert.equal(
    result,
    "https://example.com/?utm_campaign=%D0%BB%D1%96%D1%82%D0%BE+2026+%26+more&promo=a%3Db%23c",
  );
  assert.equal(new URL(result).searchParams.get("utm_campaign"), "літо 2026 & more");
});

test("a destination that is not a web address gives no final URL", () => {
  for (const base of ["", "not a url", "javascript:alert(1)", "/relative"]) {
    assert.equal(buildFinalUrl(base, utm({ source: "x" }), {}), null, base);
  }
});

// --- Destination checks ----------------------------------------------------

test("http and https destinations are accepted", () => {
  for (const url of [
    "https://example.com",
    "http://example.com/path?x=1",
    "HTTPS://Example.com/Path",
    "https://sub.example.com:8443/a#b",
  ]) {
    assert.equal(isDestinationUrl(url), true, url);
  }
});

test("anything but an absolute http(s) address is refused", () => {
  for (const url of [
    "",
    "   ",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/file",
    "file:///etc/passwd",
    "/relative/path",
    "//example.com/protocol-relative",
    "example.com",
    "https://",
    "not a url",
  ]) {
    assert.equal(isDestinationUrl(url), false, JSON.stringify(url));
  }
});

// --- Custom codes ----------------------------------------------------------

test("a custom code is accepted and returned in lowercase", () => {
  assert.deepEqual(normalizeCode("lviv-2011"), { ok: true, code: "lviv-2011" });
  assert.deepEqual(normalizeCode("  K3F9X "), { ok: true, code: "k3f9x" });
  assert.deepEqual(normalizeCode("Lviv-2011"), { ok: true, code: "lviv-2011" });
});

test("a custom code must be 3 to 40 characters", () => {
  for (const code of ["", "a", "ab"]) {
    const result = normalizeCode(code);
    assert.equal(result.ok, false, code);
    assert.equal(result.reason, "length", code);
  }
  assert.equal(normalizeCode("abc").ok, true);
  assert.equal(normalizeCode("a".repeat(40)).ok, true);
  const tooLong = normalizeCode("a".repeat(41));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.reason, "length");
});

test("a custom code is limited to letters a-z, digits and hyphens", () => {
  for (const code of ["has space", "under_score", "dot.ted", "cyrillic-код", "q?x", "a/b", "emoji🙂ok", "robots.txt"]) {
    const result = normalizeCode(code);
    assert.equal(result.ok, false, code);
    assert.equal(result.reason, "chars", code);
  }
});

test("a custom code cannot start or end with a hyphen", () => {
  for (const code of ["-abc", "abc-", "-abc-"]) {
    const result = normalizeCode(code);
    assert.equal(result.ok, false, code);
    assert.equal(result.reason, "edge", code);
  }
  assert.equal(normalizeCode("a-b-c").ok, true);
});

test("reserved codes are refused, whatever the case", () => {
  for (const code of [
    "admin", "api", "events", "app", "posters", "login", "logout", "sitemap",
    "robots", "favicon", "mortal-combat", "about", "tickets", "merch", "shop", "contact",
    "Admin", "EVENTS",
  ]) {
    const result = normalizeCode(code);
    assert.equal(result.ok, false, code);
    assert.equal(result.reason, "reserved", code);
  }
});

test("every refusal carries a message for the form", () => {
  for (const code of ["ab", "has space", "-abc", "admin"]) {
    const result = normalizeCode(code);
    assert.equal(result.ok, false);
    assert.equal(typeof result.error, "string");
    assert.notEqual(result.error, "");
  }
});

test("every top-level page and public directory is reserved", () => {
  // Fails when a page or public folder is added without updating the list;
  // a page added later would silently shadow a code that already exists.
  const pages = readdirSync(new URL("../src/pages/", import.meta.url))
    .filter((name) => !name.startsWith("_") && !name.startsWith("["))
    .map((name) => name.replace(/\.(astro|ts)$/, ""))
    .filter((name) => name !== "index");
  const publicDirs = readdirSync(new URL("../public/", import.meta.url), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  for (const name of [...pages, ...publicDirs]) {
    assert.ok(RESERVED_CODES.has(name), `"${name}" is a route or folder but not a reserved code`);
  }
});

// --- Random codes ----------------------------------------------------------

test("random codes use lowercase letters and digits 2-9, minus look-alikes", () => {
  assert.equal(CODE_ALPHABET, "abcdefghjkmnpqrstuvwxyz23456789");
  for (const lookAlike of "01oli") {
    assert.ok(!CODE_ALPHABET.includes(lookAlike), lookAlike);
  }
});

test("a random code is 6 characters from that alphabet", () => {
  assert.equal(RANDOM_CODE_LENGTH, 6);
  for (let i = 0; i < 200; i++) {
    const code = generateCode(secureRandom);
    assert.match(code, /^[abcdefghjkmnpqrstuvwxyz2-9]{6}$/);
  }
});

test("random codes follow the random source, so they are reproducible", () => {
  // 0 -> first letter, 0.5 -> index 15 ("s"), 0.999 -> last character, and so on.
  const values = [0, 0.5, 0.999, 0.1, 0.2, 0.3];
  let i = 0;
  assert.equal(generateCode(() => values[i++]), "as9dgk");
  assert.equal(generateCode(() => 0), "aaaaaa");
});

test("the secure random source stays in [0, 1) and varies", () => {
  const seen = new Set();
  for (let i = 0; i < 100; i++) {
    const value = secureRandom();
    assert.ok(value >= 0 && value < 1);
    seen.add(value);
  }
  assert.ok(seen.size > 90);
});

// --- Link form -------------------------------------------------------------

/** A form as the browser sends it; repeated extra_key/extra_value fields pair up by position. */
function formOf(fields) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) form.append(name, v);
  }
  return form;
}

const validLink = {
  title: "Афіша Львів, сторіс",
  created_by: "Оля",
  url: "https://tickets.example.com/show?event=42",
  utm_source: "instagram",
  utm_medium: "story",
  utm_campaign: "lviv-2026",
  utm_term: "",
  utm_content: "",
  extra_key: ["ref", ""],
  extra_value: ["partner-7", ""],
  code: "",
};

test("a valid link form gives typed input with the final URL rebuilt on the server", () => {
  const parsed = parseLinkForm(formOf(validLink), { editing: false });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.input, {
    title: "Афіша Львів, сторіс",
    createdBy: "Оля",
    baseUrl: "https://tickets.example.com/show?event=42",
    utm: { source: "instagram", medium: "story", campaign: "lviv-2026", term: "", content: "" },
    extra: { ref: "partner-7" },
    code: null,
    finalUrl:
      "https://tickets.example.com/show?event=42&utm_source=instagram&utm_medium=story&utm_campaign=lviv-2026&ref=partner-7",
  });
});

test("a typed code is normalized; an empty one means a random code", () => {
  const typed = parseLinkForm(formOf({ ...validLink, code: " Lviv-2011 " }), { editing: false });
  assert.equal(typed.ok, true);
  assert.equal(typed.input.code, "lviv-2011");

  const blank = parseLinkForm(formOf({ ...validLink, code: "   " }), { editing: false });
  assert.equal(blank.ok, true);
  assert.equal(blank.input.code, null);
});

test("title and created-by are required", () => {
  const parsed = parseLinkForm(formOf({ ...validLink, title: "  ", created_by: "" }), { editing: false });
  assert.equal(parsed.ok, false);
  assert.deepEqual(Object.keys(parsed.errors).sort(), ["createdBy", "title"]);
  for (const message of Object.values(parsed.errors)) assert.notEqual(message, "");
});

test("a destination that is not http(s) is an error on the url field", () => {
  for (const url of ["", "javascript:alert(1)", "ftp://example.com", "/relative", "example.com"]) {
    const parsed = parseLinkForm(formOf({ ...validLink, url }), { editing: false });
    assert.equal(parsed.ok, false, url);
    assert.deepEqual(Object.keys(parsed.errors), ["url"], url);
  }
});

test("a bad custom code is an error on the code field", () => {
  for (const code of ["ab", "has space", "-abc", "admin", "robots.txt"]) {
    const parsed = parseLinkForm(formOf({ ...validLink, code }), { editing: false });
    assert.equal(parsed.ok, false, code);
    assert.deepEqual(Object.keys(parsed.errors), ["code"], code);
  }
});

test("a rejected form comes back with every value exactly as typed", () => {
  const typed = {
    title: "  Мій  заголовок ",
    created_by: " Оля",
    url: "javascript:alert(1)",
    utm_source: "Instagram ",
    utm_medium: "",
    utm_campaign: "Літо",
    utm_term: "t",
    utm_content: "c",
    extra_key: ["ref", "promo", ""],
    extra_value: ["a b", "", ""],
    code: " K3F9X ",
  };
  const parsed = parseLinkForm(formOf(typed), { editing: false });
  assert.equal(parsed.ok, false);
  assert.deepEqual(parsed.values, {
    title: "  Мій  заголовок ",
    createdBy: " Оля",
    url: "javascript:alert(1)",
    utm: { source: "Instagram ", medium: "", campaign: "Літо", term: "t", content: "c" },
    extra: [
      { key: "ref", value: "a b" },
      { key: "promo", value: "" },
    ],
    code: " K3F9X ",
  });
});

test("blank extra rows are padding; a key without a value is skipped, not an error", () => {
  const parsed = parseLinkForm(
    formOf({ ...validLink, extra_key: ["ref", "promo", ""], extra_value: ["x", "", ""] }),
    { editing: false },
  );
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.input.extra, { ref: "x" });
});

test("an extra value without a key, a repeated key, or a utm_ key is an error on extra", () => {
  const cases = [
    { extra_key: [""], extra_value: ["orphan"] },
    { extra_key: ["ref", "ref"], extra_value: ["1", "2"] },
    { extra_key: ["utm_source"], extra_value: ["x"] },
    { extra_key: ["bad key"], extra_value: ["x"] },
    { extra_key: ["a&b"], extra_value: ["x"] },
  ];
  for (const fields of cases) {
    const parsed = parseLinkForm(formOf({ ...validLink, ...fields }), { editing: false });
    assert.equal(parsed.ok, false, JSON.stringify(fields));
    assert.deepEqual(Object.keys(parsed.errors), ["extra"], JSON.stringify(fields));
  }
});

test("surrounding whitespace is trimmed in the saved input", () => {
  const parsed = parseLinkForm(
    formOf({ ...validLink, title: "  T  ", created_by: " Оля ", url: " https://example.com/ ", utm_source: " ig " }),
    { editing: false },
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.input.title, "T");
  assert.equal(parsed.input.createdBy, "Оля");
  assert.equal(parsed.input.baseUrl, "https://example.com/");
  assert.equal(parsed.input.utm.source, "ig");
});

test("when editing, the code is ignored and created-by is not asked for", () => {
  const parsed = parseLinkForm(
    formOf({ ...validLink, code: "not valid!!", created_by: "" }),
    { editing: true },
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.input.code, null);
});

// --- Preset form -----------------------------------------------------------

test("a valid preset form gives a name, UTM values and extra parameters", () => {
  const parsed = parsePresetForm(
    formOf({
      name: " Instagram story ",
      utm_source: "instagram",
      utm_medium: "story",
      utm_campaign: "",
      utm_term: "",
      utm_content: "",
      extra_key: ["ref"],
      extra_value: ["ig"],
    }),
  );
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.input, {
    name: "Instagram story",
    utm: { source: "instagram", medium: "story", campaign: "", term: "", content: "" },
    extra: { ref: "ig" },
  });
});

test("a preset needs only a name; every UTM value is optional", () => {
  const parsed = parsePresetForm(formOf({ name: "Empty" }));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.input.utm, { source: "", medium: "", campaign: "", term: "", content: "" });
  assert.deepEqual(parsed.input.extra, {});
});

test("a preset without a name, or with bad extra parameters, comes back as typed with errors", () => {
  const parsed = parsePresetForm(
    formOf({ name: "  ", utm_source: "tg ", extra_key: ["utm_medium"], extra_value: ["x"] }),
  );
  assert.equal(parsed.ok, false);
  assert.deepEqual(Object.keys(parsed.errors).sort(), ["extra", "name"]);
  assert.equal(parsed.values.name, "  ");
  assert.equal(parsed.values.utm.source, "tg ");
});

// --- Live preview ----------------------------------------------------------

test("the preview reads rows and fields as typed, and never throws on a half-filled form", () => {
  assert.equal(
    previewFinalUrl(
      " https://example.com/buy ",
      utm({ source: " ig ", medium: "" }),
      [
        { key: " ref ", value: " p7 " },
        { key: "", value: "" },
        { key: "lonely", value: "" },
        { key: "", value: "orphan" },
        { key: "bad key", value: "x" },
      ],
    ),
    "https://example.com/buy?utm_source=ig&ref=p7",
  );
  assert.equal(previewFinalUrl("", NO_UTM, []), null);
  assert.equal(previewFinalUrl("javascript:alert(1)", NO_UTM, []), null);
});

test("only lowercase codes of the right length and characters are worth a lookup", () => {
  for (const code of ["abc", "lviv-2011", "a".repeat(40), "-edge-"]) {
    assert.equal(isCodeShape(code), true, code);
  }
  for (const code of ["", "ab", "a".repeat(41), "wp-admin.php", "UPPER", "a b", "код"]) {
    assert.equal(isCodeShape(code), false, code);
  }
});
