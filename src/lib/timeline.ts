// Click timeline buckets in Kyiv time. Pure: no `cloudflare:workers` import, so
// `node --test` can load it directly.

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

const TIME_ZONE = "Europe/Kyiv";

export interface TimelineRow {
  /** Bucket start, epoch ms. */
  start: number;
  clicks: number;
}

export interface TimelinePoint {
  start: number;
  clicks: number;
  /** The bucket that contains "now": it is still filling up. */
  partial: boolean;
}

export interface TimelineTick {
  index: number;
  label: string;
}

export interface Timeline {
  points: TimelinePoint[];
  peak: number;
  ticks: TimelineTick[];
}

/** Kyiv's offset from UTC at an instant, in ms: +2h in winter, +3h in summer. */
export function kyivOffsetMs(at: number): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wallAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return wallAsUtc - Math.floor(at / 1000) * 1000;
}

/** The last 1, 3 and 7 days are shown by the hour, everything longer by the day. */
export function bucketMsFor(range: string): number {
  return range === "1" || range === "3" || range === "7" ? HOUR_MS : DAY_MS;
}

/** Start of the bucket that contains `at`. Buckets are aligned to Kyiv wall-clock time. */
export function bucketStart(at: number, bucketMs: number, offsetMs: number): number {
  return Math.floor((at + offsetMs) / bucketMs) * bucketMs - offsetMs;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** `dd.mm` of a bucket start. Formats `start + offset` as UTC, so it matches the buckets. */
export function formatDayMonth(start: number, offsetMs: number): string {
  const date = new Date(start + offsetMs);
  return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}`;
}

function formatHour(at: number, offsetMs: number): string {
  return `${pad(new Date(at + offsetMs).getUTCHours())}:00`;
}

/** "клік" / "кліки" / "кліків" for a count. */
export function clicksWord(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return "клік";
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return "кліки";
  return "кліків";
}

export function formatClicks(count: number): string {
  return `${count} ${clicksWord(count)}`;
}

/**
 * Tooltip text of one bar. `withDate: false` leaves the date out of an hourly
 * tooltip, for the 1-day range where the day is obvious.
 */
export function pointTitle(
  point: TimelinePoint,
  bucketMs: number,
  offsetMs: number,
  withDate = true,
): string {
  const day = formatDayMonth(point.start, offsetMs);
  const hours = `${formatHour(point.start, offsetMs)}–${formatHour(point.start + bucketMs, offsetMs)}`;
  const when = bucketMs === HOUR_MS ? (withDate ? `${day}, ${hours}` : hours) : day;
  return `${when} · ${formatClicks(point.clicks)}${point.partial ? " (неповна)" : ""}`;
}

const DAY_LABEL_STEPS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365, 730];
const MAX_DAY_LABELS = 10;

/** Days between labels, so that a daily chart gets about ten labels or fewer. */
function dayLabelStep(count: number): number {
  const step = DAY_LABEL_STEPS.find((candidate) => Math.ceil(count / candidate) <= MAX_DAY_LABELS);
  return step ?? Math.ceil(count / MAX_DAY_LABELS);
}

/**
 * Zero-filled buckets from the one containing `since` to the one containing
 * `now`. With `since = 0` (all time) the chart starts at the first click, and
 * with no rows there is nothing to draw. `offsetMs` is one fixed UTC offset for
 * the whole range, so inside a range that crosses a DST change the bars can be
 * off by up to an hour.
 */
export function buildTimeline(input: {
  rows: TimelineRow[];
  since: number;
  now: number;
  bucketMs: number;
  offsetMs: number;
}): Timeline {
  const { rows, since, now, bucketMs, offsetMs } = input;

  let first: number;
  if (since > 0) {
    first = bucketStart(since, bucketMs, offsetMs);
  } else if (rows.length > 0) {
    first = Math.min(...rows.map((row) => row.start));
  } else {
    return { points: [], peak: 0, ticks: [] };
  }

  const last = bucketStart(now, bucketMs, offsetMs);
  const count = Math.max(0, Math.round((last - first) / bucketMs) + 1);

  const clicksByIndex = new Map<number, number>();
  for (const row of rows) {
    const index = Math.round((row.start - first) / bucketMs);
    clicksByIndex.set(index, (clicksByIndex.get(index) ?? 0) + row.clicks);
  }

  const points: TimelinePoint[] = [];
  let peak = 0;
  for (let index = 0; index < count; index += 1) {
    const clicks = clicksByIndex.get(index) ?? 0;
    peak = Math.max(peak, clicks);
    points.push({
      start: first + index * bucketMs,
      clicks,
      partial: index === count - 1,
    });
  }

  const ticks: TimelineTick[] = [];
  if (bucketMs === HOUR_MS) {
    // Up to two days: a label every 3 hours (the date at midnight). Longer:
    // only the midnights, labelled with the date.
    const shortRange = count <= 48;
    points.forEach((point, index) => {
      const sinceMidnight = (((point.start + offsetMs) % DAY_MS) + DAY_MS) % DAY_MS;
      if (sinceMidnight === 0) {
        ticks.push({ index, label: formatDayMonth(point.start, offsetMs) });
      } else if (shortRange && sinceMidnight % (3 * HOUR_MS) === 0) {
        ticks.push({ index, label: formatHour(point.start, offsetMs) });
      }
    });
  } else {
    const step = dayLabelStep(count);
    points.forEach((point, index) => {
      if (index % step === 0) {
        ticks.push({ index, label: formatDayMonth(point.start, offsetMs) });
      }
    });
  }

  return { points, peak, ticks };
}

/**
 * Whole-number y-axis for a chart whose tallest value is `peak`: about four
 * intervals with a step of 1, 2, 5, 10, 20, 50 and so on, topped by the first
 * tick at or above the peak. Always has at least the ticks 0 and 1.
 */
export function yAxis(peak: number): { max: number; ticks: number[] } {
  const raw = Math.max(1, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((factor) => factor * magnitude).find((value) => value >= raw)!;
  const max = Math.max(step, Math.ceil(peak / step) * step);
  const ticks: number[] = [];
  for (let value = 0; value <= max; value += step) ticks.push(value);
  return { max, ticks };
}
