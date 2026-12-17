// The pure half of the link click timeline. Imports the TypeScript source
// directly (Node strips the types), so it does not need a build.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS,
  HOUR_MS,
  bucketMsFor,
  buildTimeline,
  clicksWord,
  formatClicks,
  kyivOffsetMs,
  pointTitle,
  yAxis,
} from "../src/lib/timeline.ts";

const WINTER = 2 * HOUR_MS;
const SUMMER = 3 * HOUR_MS;

test("kyivOffsetMs is +2h in winter and +3h in summer", () => {
  assert.equal(kyivOffsetMs(Date.UTC(2026, 11, 17, 12)), WINTER);
  assert.equal(kyivOffsetMs(Date.UTC(2026, 6, 1, 12)), SUMMER);
});

test("bucketMsFor: 1, 3 and 7 days by the hour, the rest by the day", () => {
  assert.equal(bucketMsFor("1"), HOUR_MS);
  assert.equal(bucketMsFor("3"), HOUR_MS);
  assert.equal(bucketMsFor("7"), HOUR_MS);
  for (const range of ["30", "90", "all"]) assert.equal(bucketMsFor(range), DAY_MS);
});

test("empty buckets between clicks are filled with zeros", () => {
  const first = Date.UTC(2026, 11, 10, -2); // Kyiv midnight of 10.12
  const timeline = buildTimeline({
    rows: [
      { start: first, clicks: 4 },
      { start: first + 3 * DAY_MS, clicks: 7 },
    ],
    since: 0,
    now: first + 3 * DAY_MS + 5 * HOUR_MS,
    bucketMs: DAY_MS,
    offsetMs: WINTER,
  });
  assert.deepEqual(
    timeline.points.map((point) => point.clicks),
    [4, 0, 0, 7],
  );
  assert.equal(timeline.peak, 7);
});

test("hourly 7-day range: 169 buckets, only the one holding now is partial", () => {
  const now = Date.UTC(2026, 11, 17, 12, 20);
  const timeline = buildTimeline({
    rows: [],
    since: now - 7 * DAY_MS,
    now,
    bucketMs: HOUR_MS,
    offsetMs: WINTER,
  });
  assert.equal(timeline.points.length, 169);
  const last = timeline.points.at(-1);
  assert.ok(last.start <= now && now < last.start + HOUR_MS);
  assert.equal(last.partial, true);
  assert.ok(timeline.points.slice(0, -1).every((point) => !point.partial));
});

test("daily buckets begin at Kyiv midnight, not UTC midnight", () => {
  // 23:30 UTC on 16.12 is 01:30 on 17.12 in Kyiv (winter).
  const click = Date.UTC(2026, 11, 16, 23, 30);
  const now = Date.UTC(2026, 11, 17, 12);
  const timeline = buildTimeline({
    rows: [{ start: Math.floor((click + WINTER) / DAY_MS) * DAY_MS - WINTER, clicks: 1 }],
    since: now - 3 * DAY_MS,
    now,
    bucketMs: DAY_MS,
    offsetMs: WINTER,
  });
  const hit = timeline.points.find((point) => point.clicks === 1);
  assert.equal(hit.start, Date.UTC(2026, 11, 16, 22)); // 17.12 00:00 Kyiv
  assert.match(pointTitle(hit, DAY_MS, WINTER), /^17\.12 · 1 клік/);
});

for (const [name, now] of [
  ["March", Date.UTC(2026, 2, 31, 12)], // clocks went forward on 29.03
  ["October", Date.UTC(2026, 9, 27, 12)], // clocks went back on 25.10
]) {
  test(`7-day hourly range across the ${name} DST change`, () => {
    const offsetMs = kyivOffsetMs(now);
    const timeline = buildTimeline({
      rows: [],
      since: now - 7 * DAY_MS,
      now,
      bucketMs: HOUR_MS,
      offsetMs,
    });
    assert.equal(timeline.points.length, 169);
    const starts = timeline.points.map((point) => point.start);
    assert.equal(new Set(starts).size, starts.length);
    assert.ok(starts.every((start, index) => index === 0 || start - starts[index - 1] === HOUR_MS));
    const labels = timeline.ticks.map((tick) => tick.label);
    assert.equal(new Set(labels).size, labels.length);
    assert.ok(labels.length >= 7 && labels.length <= 8);
  });
}

test("all-time range with no clicks has no points", () => {
  const timeline = buildTimeline({
    rows: [],
    since: 0,
    now: Date.UTC(2026, 11, 17),
    bucketMs: DAY_MS,
    offsetMs: WINTER,
  });
  assert.deepEqual(timeline, { points: [], peak: 0, ticks: [] });
});

test("hourly ticks fall only on Kyiv midnights", () => {
  const now = Date.UTC(2026, 11, 17, 12);
  const timeline = buildTimeline({
    rows: [],
    since: now - 7 * DAY_MS,
    now,
    bucketMs: HOUR_MS,
    offsetMs: WINTER,
  });
  assert.ok(timeline.ticks.length >= 7);
  for (const tick of timeline.ticks) {
    const start = timeline.points[tick.index].start;
    assert.equal((start + WINTER) % DAY_MS, 0);
  }
  assert.match(timeline.ticks[0].label, /^\d\d\.\d\d$/);
});

test("daily ranges get about ten labels or fewer", () => {
  const now = Date.UTC(2026, 11, 17, 12);
  for (const days of [30, 90, 400]) {
    const timeline = buildTimeline({
      rows: [],
      since: now - days * DAY_MS,
      now,
      bucketMs: DAY_MS,
      offsetMs: WINTER,
    });
    assert.ok(timeline.points.length > days);
    assert.ok(timeline.ticks.length >= 2, `${days} days: ${timeline.ticks.length} labels`);
    assert.ok(timeline.ticks.length <= 10, `${days} days: ${timeline.ticks.length} labels`);
  }
});

test("tooltips: hourly range, daily range, partial bucket", () => {
  const start = Date.UTC(2026, 11, 17, 12); // 14:00 Kyiv
  assert.equal(
    pointTitle({ start, clicks: 3, partial: false }, HOUR_MS, WINTER),
    "17.12, 14:00–15:00 · 3 кліки",
  );
  assert.equal(
    pointTitle({ start: Date.UTC(2026, 11, 16, 21), clicks: 1, partial: true }, HOUR_MS, WINTER),
    "16.12, 23:00–00:00 · 1 клік (неповна)",
  );
  assert.equal(
    pointTitle({ start, clicks: 3, partial: false }, HOUR_MS, WINTER, false),
    "14:00–15:00 · 3 кліки",
  );
  assert.equal(
    pointTitle({ start: Date.UTC(2026, 11, 16, 22), clicks: 5, partial: false }, DAY_MS, WINTER),
    "17.12 · 5 кліків",
  );
});

test("Ukrainian plurals of клік", () => {
  assert.equal(formatClicks(1), "1 клік");
  assert.equal(formatClicks(2), "2 кліки");
  assert.equal(formatClicks(5), "5 кліків");
  assert.equal(formatClicks(11), "11 кліків");
  assert.equal(formatClicks(21), "21 клік");
  assert.equal(clicksWord(0), "кліків");
  assert.equal(clicksWord(12), "кліків");
  assert.equal(clicksWord(24), "кліки");
});

test("yAxis: whole-number ticks, topped by the first tick at or above the peak", () => {
  assert.deepEqual(yAxis(0), { max: 1, ticks: [0, 1] });
  assert.deepEqual(yAxis(3), { max: 3, ticks: [0, 1, 2, 3] });
  assert.deepEqual(yAxis(5), { max: 6, ticks: [0, 2, 4, 6] });
  assert.deepEqual(yAxis(28), { max: 30, ticks: [0, 10, 20, 30] });
  for (const peak of [1, 2, 7, 13, 99, 100, 101, 640, 12345]) {
    const { max, ticks } = yAxis(peak);
    assert.ok(max >= peak, `${peak}: max ${max}`);
    assert.ok(ticks.length >= 2 && ticks.length <= 6, `${peak}: ${ticks.length} ticks`);
    assert.ok(ticks.every(Number.isInteger));
  }
});

test("1-day range: 25 hourly buckets, a label every 3 hours, the date at midnight", () => {
  const now = Date.UTC(2026, 11, 17, 14, 20); // 16:20 Kyiv
  const timeline = buildTimeline({
    rows: [],
    since: now - DAY_MS,
    now,
    bucketMs: HOUR_MS,
    offsetMs: WINTER,
  });
  assert.equal(timeline.points.length, 25);
  assert.equal(timeline.points.at(-1).partial, true);
  assert.ok(timeline.ticks.length >= 8 && timeline.ticks.length <= 9);
  for (const tick of timeline.ticks) {
    const start = timeline.points[tick.index].start;
    const sinceMidnight = (start + WINTER) % DAY_MS;
    assert.equal(sinceMidnight % (3 * HOUR_MS), 0);
    assert.match(tick.label, sinceMidnight === 0 ? /^\d\d\.\d\d$/ : /^\d\d:00$/);
  }
  assert.ok(timeline.ticks.some((tick) => tick.label === "15:00"));
});
