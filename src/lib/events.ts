import { env } from "cloudflare:workers";
import { eventSlug, type EventInput } from "./event-form";

/**
 * Events shown on /events, created and edited from /admin/events.
 *
 * One event = one card = one ticket link. An event running several sessions
 * is one row per session, so every card has an unambiguous click target and
 * each session's clicks are counted separately under its own slug.
 */

export interface EventRecord extends EventInput {
  /** Fixed at creation; see eventSlug(). */
  slug: string;
  /** POSTERS KV key, or null to show the logo instead. */
  coverKey: string | null;
  /** Taken off /events by an admin; /go/<slug> goes back to the list. */
  hidden: boolean;
}

interface EventRow {
  slug: string;
  title: string;
  starts_at: number;
  city: string;
  venue: string | null;
  url: string;
  cover_key: string | null;
  priority: number;
  hidden: number;
}

const toRecord = (row: EventRow): EventRecord => ({
  slug: row.slug,
  title: row.title,
  startsAt: row.starts_at,
  city: row.city,
  venue: row.venue,
  url: row.url,
  coverKey: row.cover_key,
  priority: row.priority === 1,
  hidden: row.hidden === 1,
});

/** Thrown when the table can't be read; /admin turns this into a setup hint. */
export class EventsUnavailableError extends Error {
  constructor(
    message: string,
    /** Shown to the operator on the admin page. */
    readonly hint: string,
  ) {
    super(message);
  }
}

function database(): D1Database {
  const db = env.DB;
  // A renamed or missing binding would otherwise surface as an opaque
  // "cannot read properties of undefined" from deep inside a query.
  if (!db) {
    throw new EventsUnavailableError(
      "D1 binding DB is not available",
      'Немає прив\'язки D1 з іменем "DB". Перевір d1_databases у wrangler.jsonc і передеплой.',
    );
  }
  return db;
}

/** Turns "no such table" into a runnable instruction, and rethrows the rest. */
function rethrow(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/no such table/i.test(message)) {
    throw new EventsUnavailableError(
      message,
      "Таблиця events ще не створена. Застосуй міграцію: npm run db:migrate:remote (або db:migrate:local для локальної розробки).",
    );
  }
  throw error;
}

/**
 * Events that have not started yet, hidden ones included, in /events order:
 * priority events first, date order within each group.
 */
export async function loadUpcomingEvents(): Promise<EventRecord[]> {
  try {
    const { results } = await database()
      .prepare(
        `SELECT * FROM events WHERE starts_at >= ?
         ORDER BY priority DESC, starts_at ASC`,
      )
      .bind(Date.now())
      .all<EventRow>();
    return (results ?? []).map(toRecord);
  } catch (error) {
    rethrow(error);
  }
}

/**
 * What /events lists, resolving to nothing on any failure: an unapplied
 * migration or an unreachable D1 shows the "no events yet" message rather than
 * an error page.
 */
export async function loadListedEventsSafe(): Promise<EventRecord[]> {
  try {
    return (await loadUpcomingEvents()).filter((event) => !event.hidden);
  } catch (error) {
    console.error("events read failed", error);
    return [];
  }
}

export async function loadEvent(slug: string): Promise<EventRecord | null> {
  try {
    const row = await database()
      .prepare("SELECT * FROM events WHERE slug = ?")
      .bind(slug)
      .first<EventRow>();
    return row ? toRecord(row) : null;
  } catch (error) {
    rethrow(error);
  }
}

/** For /go/<slug>, which falls back to the list on any failure. */
export async function loadEventSafe(slug: string): Promise<EventRecord | null> {
  try {
    return await loadEvent(slug);
  } catch (error) {
    console.error("event read failed", error);
    return null;
  }
}

/**
 * Titles by slug for /admin/stats. Slugs of events that predate this table
 * have no row and are shown as they are.
 */
export async function loadEventTitles(): Promise<Map<string, string>> {
  try {
    const { results } = await database()
      .prepare("SELECT slug, title FROM events")
      .all<{ slug: string; title: string }>();
    return new Map((results ?? []).map((row) => [row.slug, row.title]));
  } catch (error) {
    console.error("events read failed", error);
    return new Map();
  }
}

/** Saves a new event and returns its slug. */
export async function createEvent(
  input: EventInput,
  coverKey: string | null,
): Promise<string> {
  try {
    const db = database();
    // Only the slugs that could collide: this start minute and its -2, -3…
    const prefix = eventSlug(input.startsAt, new Set());
    const { results } = await db
      .prepare("SELECT slug FROM events WHERE slug = ? OR slug LIKE ?")
      .bind(prefix, `${prefix}-%`)
      .all<{ slug: string }>();
    const slug = eventSlug(
      input.startsAt,
      new Set((results ?? []).map((row) => row.slug)),
    );

    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO events
           (slug, title, starts_at, city, venue, url, cover_key, priority, hidden, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .bind(
        slug,
        input.title,
        input.startsAt,
        input.city,
        input.venue,
        input.url,
        coverKey,
        input.priority ? 1 : 0,
        now,
        now,
      )
      .run();
    return slug;
  } catch (error) {
    rethrow(error);
  }
}

/** Overwrites everything but the slug and the hidden switch. */
export async function updateEvent(
  slug: string,
  input: EventInput,
  coverKey: string | null,
): Promise<void> {
  try {
    await database()
      .prepare(
        `UPDATE events SET
           title = ?, starts_at = ?, city = ?, venue = ?, url = ?,
           cover_key = ?, priority = ?, updated_at = ?
         WHERE slug = ?`,
      )
      .bind(
        input.title,
        input.startsAt,
        input.city,
        input.venue,
        input.url,
        coverKey,
        input.priority ? 1 : 0,
        Date.now(),
        slug,
      )
      .run();
  } catch (error) {
    rethrow(error);
  }
}

export async function setHidden(slug: string, hidden: boolean): Promise<void> {
  try {
    await database()
      .prepare("UPDATE events SET hidden = ?, updated_at = ? WHERE slug = ?")
      .bind(hidden ? 1 : 0, Date.now(), slug)
      .run();
  } catch (error) {
    rethrow(error);
  }
}
