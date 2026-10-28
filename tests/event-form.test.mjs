// The pure half of /admin/events. Imports the TypeScript source directly
// (Node strips the types), so it does not need a build.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TITLE,
  MAX_POSTER_BYTES,
  eventSlug,
  formatKyivLocal,
  parseEventForm,
  parseKyivLocal,
  posterKey,
  posterProblem,
} from "../src/lib/event-form.ts";

const webpHead = (size = 1000) => {
  const bytes = new Uint8Array(12);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  new DataView(bytes.buffer).setUint32(4, size - 8, true);
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  return bytes;
};

test("Kyiv local time is +03:00 in summer", () => {
  assert.equal(
    parseKyivLocal("2026-09-17T17:00"),
    Date.parse("2026-09-17T17:00:00+03:00"),
  );
});

test("Kyiv local time is +02:00 in winter", () => {
  assert.equal(
    parseKyivLocal("2026-11-20T17:00"),
    Date.parse("2026-11-20T17:00:00+02:00"),
  );
});

test("Kyiv local time is right on both sides of the DST switches", () => {
  // Clocks go forward 2027-03-28 03:00 and back 2026-10-25 04:00.
  assert.equal(parseKyivLocal("2027-03-28T02:30"), Date.parse("2027-03-28T02:30:00+02:00"));
  assert.equal(parseKyivLocal("2027-03-28T05:00"), Date.parse("2027-03-28T05:00:00+03:00"));
  assert.equal(parseKyivLocal("2026-10-25T02:00"), Date.parse("2026-10-25T02:00:00+03:00"));
  assert.equal(parseKyivLocal("2026-10-25T05:00"), Date.parse("2026-10-25T05:00:00+02:00"));
});

test("Kyiv local time round-trips for the edit form", () => {
  for (const value of ["2026-11-20T17:00", "2027-07-01T12:30", "2027-01-01T00:00"]) {
    assert.equal(formatKyivLocal(parseKyivLocal(value)), value);
  }
});

test("Kyiv local time rejects anything but a datetime-local value", () => {
  for (const value of ["", "2026-11-20", "2026-11-20 17:00", "tomorrow"]) {
    assert.equal(parseKyivLocal(value), null);
  }
});

test("slug is the Kyiv start, whatever the UTC date", () => {
  // 00:30 in Kyiv is still the previous day in UTC.
  const startsAt = parseKyivLocal("2026-11-21T00:30");
  assert.equal(eventSlug(startsAt, new Set()), "2026-11-21-0030");
});

test("slug collisions get -2, -3…", () => {
  const startsAt = parseKyivLocal("2026-11-20T17:00");
  assert.equal(eventSlug(startsAt, new Set(["2026-11-20-1700"])), "2026-11-20-1700-2");
  assert.equal(
    eventSlug(startsAt, new Set(["2026-11-20-1700", "2026-11-20-1700-2"])),
    "2026-11-20-1700-3",
  );
  // A gap is reused rather than counting past it.
  assert.equal(
    eventSlug(startsAt, new Set(["2026-11-20-1700", "2026-11-20-1700-3"])),
    "2026-11-20-1700-2",
  );
});

test("a small webp passes", () => {
  assert.equal(posterProblem(1000, webpHead()), null);
  assert.equal(posterProblem(MAX_POSTER_BYTES, webpHead()), null);
});

test("a webp over 500 KB is refused", () => {
  assert.match(posterProblem(MAX_POSTER_BYTES + 1, webpHead()), /завеликий/);
});

test("a renamed JPEG or PNG is refused", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  assert.match(posterProblem(1000, jpeg), /не \.webp/);
  assert.match(posterProblem(1000, png), /не \.webp/);
});

test("an empty or truncated file is refused", () => {
  assert.match(posterProblem(0, new Uint8Array()), /порожній/);
  assert.match(posterProblem(4, webpHead().subarray(0, 4)), /не \.webp/);
});

test("poster key is stable and content-addressed", async () => {
  const a = await posterKey(new TextEncoder().encode("a"));
  assert.match(a, /^[0-9a-f]{16}\.webp$/);
  assert.equal(await posterKey(new TextEncoder().encode("a")), a);
  assert.notEqual(await posterKey(new TextEncoder().encode("b")), a);
});

const NOW = Date.parse("2026-10-28T12:00:00+02:00");

function form(fields) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

test("a complete form becomes an event", () => {
  const parsed = parseEventForm(
    form({
      title: "",
      starts_at: "2026-11-20T17:00",
      city: " Київ ",
      venue: "",
      url: "https://send.monobank.ua/jar/abc",
      priority: "1",
    }),
    NOW,
  );
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.input, {
    title: DEFAULT_TITLE,
    startsAt: Date.parse("2026-11-20T17:00:00+02:00"),
    city: "Київ",
    venue: null,
    url: "https://send.monobank.ua/jar/abc",
    priority: true,
  });
});

test("date, city and url are required", () => {
  const parsed = parseEventForm(form({ title: "Щось" }), NOW);
  assert.equal(parsed.ok, false);
  assert.deepEqual(Object.keys(parsed.errors).sort(), ["city", "startsAt", "url"]);
  // What was typed comes back, so the form can be re-rendered as it was.
  assert.equal(parsed.values.title, "Щось");
});

test("a past date is refused", () => {
  const parsed = parseEventForm(
    form({ starts_at: "2026-10-01T17:00", city: "Київ", url: "https://example.com" }),
    NOW,
  );
  assert.equal(parsed.ok, false);
  assert.match(parsed.errors.startsAt, /минула/);
});

test("only a web link is accepted as the ticket url", () => {
  for (const url of ["javascript:alert(1)", "send.monobank.ua/jar/abc", "ftp://x.y"]) {
    const parsed = parseEventForm(
      form({ starts_at: "2026-11-20T17:00", city: "Київ", url }),
      NOW,
    );
    assert.equal(parsed.ok, false, url);
    assert.ok(parsed.errors.url, url);
  }
});
