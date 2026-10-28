/**
 * The pure half of /admin/events: reading the form, Kyiv wall-clock time,
 * slugs and the poster check. Nothing in here touches a binding, so the tests
 * import it straight into Node.
 */

export const TIME_ZONE = "Europe/Kyiv";

export const DEFAULT_TITLE = "Зйомки шоу КОНТРЛВЕ";

/** Upload ceiling for a poster. Checked in the browser and again in the Worker. */
export const MAX_POSTER_BYTES = 500 * 1024;

/** What an event is, as the admin form describes it. */
export interface EventInput {
  title: string;
  /** Epoch ms. */
  startsAt: number;
  city: string;
  venue: string | null;
  url: string;
  priority: boolean;
}

/** The raw strings, so a rejected form comes back exactly as it was typed. */
export interface EventFormValues {
  title: string;
  /** `YYYY-MM-DDTHH:mm` as a datetime-local input sends it, in Kyiv time. */
  startsAt: string;
  city: string;
  venue: string;
  url: string;
  priority: boolean;
}

export type EventFormErrors = Partial<Record<keyof EventFormValues, string>>;

export type ParsedEventForm =
  | { ok: true; values: EventFormValues; input: EventInput }
  | { ok: false; values: EventFormValues; errors: EventFormErrors };

const text = (form: FormData, name: string, max: number) =>
  String(form.get(name) ?? "")
    .trim()
    .slice(0, max);

export function parseEventForm(form: FormData, now: number): ParsedEventForm {
  const values: EventFormValues = {
    title: text(form, "title", 120),
    startsAt: text(form, "starts_at", 16),
    city: text(form, "city", 80),
    venue: text(form, "venue", 120),
    url: text(form, "url", 2048),
    priority: form.get("priority") === "1",
  };

  const errors: EventFormErrors = {};

  const startsAt = parseKyivLocal(values.startsAt);
  if (startsAt === null) errors.startsAt = "Вкажи дату й час.";
  // A past event never shows on /events, so saving one is always a mistake.
  else if (startsAt < now) errors.startsAt = "Ця дата вже минула.";

  if (!values.city) errors.city = "Вкажи місто.";

  if (!isTicketUrl(values.url)) {
    errors.url = "Потрібне повне посилання, що починається з https://";
  }

  if (Object.keys(errors).length > 0 || startsAt === null) {
    return { ok: false, values, errors };
  }

  return {
    ok: true,
    values,
    input: {
      title: values.title || DEFAULT_TITLE,
      startsAt,
      city: values.city,
      venue: values.venue || null,
      url: values.url,
      priority: values.priority,
    },
  };
}

/** /go/<slug> redirects here, so anything but a web link is refused. */
function isTicketUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/** Kyiv wall-clock fields of an instant. */
function kyivParts(epoch: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(epoch);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** Kyiv's offset from UTC at an instant, in ms: +2h in winter, +3h in summer. */
function kyivOffset(epoch: number): number {
  const p = kyivParts(epoch);
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return wall - Math.floor(epoch / 60_000) * 60_000;
}

/**
 * `2026-11-20T17:00`, read as Kyiv time, to epoch ms. The form says nothing
 * about the zone, and the admin means Kyiv whatever the laptop's clock is set to.
 */
export function parseKyivLocal(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  if (Number.isNaN(wall)) return null;

  // Guess with the offset at the wall time itself, then correct once in case
  // the guess landed on the other side of a DST switch.
  let epoch = wall - kyivOffset(wall);
  epoch = wall - kyivOffset(epoch);
  return epoch;
}

/** The inverse, to fill a datetime-local input when editing. */
export function formatKyivLocal(epoch: number): string {
  const p = kyivParts(epoch);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Slug for a new event: its Kyiv start, e.g. 2026-11-20-1700. Two sessions in
 * the same minute get -2, -3… It is fixed at creation and never follows a
 * later date change, because /go/<slug> links and click stats hang off it.
 */
export function eventSlug(startsAt: number, taken: ReadonlySet<string>): string {
  const p = kyivParts(startsAt);
  const base = `${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * KV key for a poster: a prefix of its SHA-256, so the same file uploaded twice
 * is stored once, and /posters/<key> can be cached forever. Shared with
 * scripts/seed-posters.mjs, which must produce the same keys.
 */
export async function posterKey(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = [...digest.subarray(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${hex}.webp`;
}

export const POSTER_KEY_PATTERN = /^[0-9a-f]{16}\.webp$/;

/** How many leading bytes posterProblem() needs to see. */
export const POSTER_HEAD_BYTES = 12;

/**
 * Why a poster upload is refused, or null if it is fine. Takes the size and
 * only the first bytes, so an oversized file is refused without reading it.
 * The signature is checked rather than the file name, so a renamed JPEG does
 * not get through.
 */
export function posterProblem(size: number, head: Uint8Array): string | null {
  if (size === 0) return "Файл порожній.";
  if (size > MAX_POSTER_BYTES) {
    return `Файл завеликий: ${Math.ceil(size / 1024)} КБ, а можна до ${MAX_POSTER_BYTES / 1024} КБ.`;
  }
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...head.subarray(from, to));
  if (head.byteLength < POSTER_HEAD_BYTES || ascii(0, 4) !== "RIFF" || ascii(8, 12) !== "WEBP") {
    return "Це не .webp файл.";
  }
  return null;
}
