import { env } from "cloudflare:workers";
import { LinksUnavailableError } from "./links";

/**
 * Read side of link_clicks, mirroring stats.ts for events. Every aggregation
 * happens in SQLite and the pages render the results on the server, with no
 * client JavaScript and no charting library. Ranges (7/30/90/all) are shared
 * with /admin/stats: see RANGES, isRangeKey and rangeStart in ./stats.
 */

/** Column whitelist — these names are interpolated into SQL, so they can never come from input. */
export const LINK_BREAKDOWNS = {
  country: "Країна",
  city: "Місто",
  device: "Пристрій",
  os: "ОС",
  browser: "Браузер",
  referrer_host: "Джерело переходу",
} as const;

export type LinkBreakdownKey = keyof typeof LINK_BREAKDOWNS;

export interface LinkBreakdownRow {
  key: string;
  clicks: number;
}

export interface LinkTimelinePoint {
  day: string;
  clicks: number;
}

export interface LinkStats {
  totals: { clicks: number; clickers: number };
  timeline: LinkTimelinePoint[];
  breakdowns: Record<LinkBreakdownKey, LinkBreakdownRow[]>;
}

export interface ClickTotals {
  /** All time. */
  total: number;
  /** Last 7 days. */
  week: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function database(): D1Database {
  const db = env.DB;
  if (!db) {
    throw new LinksUnavailableError(
      "D1 binding DB is not available",
      'Немає прив\'язки D1 з іменем "DB". Перевір d1_databases у wrangler.jsonc і передеплой.',
    );
  }
  return db;
}

/** Clicks, unique clickers, a per-day timeline and the breakdowns of one link since `since`. */
export async function loadLinkStats(code: string, since: number): Promise<LinkStats> {
  const db = database();

  const breakdownKeys = Object.keys(LINK_BREAKDOWNS) as LinkBreakdownKey[];
  const breakdownStatements = breakdownKeys.map((column) =>
    db
      .prepare(
        `SELECT COALESCE(NULLIF(${column}, ''), '—') AS key, COUNT(*) AS clicks
         FROM link_clicks
         WHERE code = ? AND ts >= ?
         GROUP BY key
         ORDER BY clicks DESC
         LIMIT 10`,
      )
      .bind(code, since),
  );

  let results: unknown[];
  try {
    results = await db.batch([
      db
        .prepare(
          `SELECT COUNT(*) AS clicks, COUNT(DISTINCT visitor_id) AS clickers
           FROM link_clicks WHERE code = ? AND ts >= ?`,
        )
        .bind(code, since),
      db
        .prepare(
          `SELECT date(ts / 1000, 'unixepoch') AS day, COUNT(*) AS clicks
           FROM link_clicks WHERE code = ? AND ts >= ? GROUP BY day ORDER BY day`,
        )
        .bind(code, since),
      ...breakdownStatements,
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such table/i.test(message)) {
      throw new LinksUnavailableError(
        message,
        "Таблиця link_clicks ще не створена. Застосуй міграцію: npm run db:migrate:remote (або db:migrate:local для локальної розробки).",
      );
    }
    throw error;
  }

  const rowsOf = <T>(index: number): T[] =>
    ((results[index] as { results?: T[] } | undefined)?.results ?? []) as T[];

  const totals = rowsOf<{ clicks: number; clickers: number }>(0)[0];

  return {
    totals: { clicks: totals?.clicks ?? 0, clickers: totals?.clickers ?? 0 },
    timeline: rowsOf<LinkTimelinePoint>(1),
    breakdowns: Object.fromEntries(
      breakdownKeys.map((key, index) => [key, rowsOf<LinkBreakdownRow>(2 + index)]),
    ) as Record<LinkBreakdownKey, LinkBreakdownRow[]>,
  };
}

/**
 * All-time and last-7-day clicks for a whole page of links in one query.
 * Codes with no clicks are simply absent from the map.
 *
 * Never throws: the numbers are context in the list, and links must stay
 * usable before the analytics table exists.
 */
export async function loadClickTotals(
  codes: string[],
): Promise<Map<string, ClickTotals>> {
  if (codes.length === 0) return new Map();

  try {
    const placeholders = codes.map(() => "?").join(", ");
    const { results } = await database()
      .prepare(
        `SELECT code, COUNT(*) AS total, SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END) AS week
         FROM link_clicks WHERE code IN (${placeholders}) GROUP BY code`,
      )
      .bind(Date.now() - WEEK_MS, ...codes)
      .all<{ code: string; total: number; week: number | null }>();

    return new Map(
      (results ?? []).map((row) => [
        row.code,
        { total: row.total, week: row.week ?? 0 },
      ]),
    );
  } catch (error) {
    console.error("link_clicks read failed", error);
    return new Map();
  }
}
