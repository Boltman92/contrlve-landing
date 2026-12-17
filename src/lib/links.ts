import { env } from "cloudflare:workers";
import {
  UTM_KEYS,
  generateCode,
  isReservedCode,
  secureRandom,
  type ExtraParams,
  type LinkInput,
  type PresetInput,
  type UtmValues,
} from "./link-form";

/**
 * D1 access for short links and UTM presets. The rules about what a code or a
 * destination may look like live in link-form.ts; this module only stores.
 *
 * Like events.ts, a missing binding or table throws LinksUnavailableError with
 * a hint the admin pages show to the operator. The public redirect uses
 * resolveLink(), which degrades to "not found" instead.
 */

export const PAGE_SIZE = 50;

export interface LinkRecord {
  /** Lowercase, fixed at creation. */
  code: string;
  title: string;
  createdBy: string;
  baseUrl: string;
  utm: UtmValues;
  extra: ExtraParams;
  /** What /<code> redirects to. */
  finalUrl: string;
  createdAt: number;
  updatedAt: number;
}

export interface PresetRecord {
  id: number;
  name: string;
  utm: UtmValues;
  extra: ExtraParams;
}

interface LinkRow {
  code: string;
  title: string;
  created_by: string;
  base_url: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  extra_params: string;
  final_url: string;
  created_at: number;
  updated_at: number;
}

interface PresetRow {
  id: number;
  name: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  extra_params: string;
}

type UtmColumns = Pick<
  LinkRow,
  "utm_source" | "utm_medium" | "utm_campaign" | "utm_term" | "utm_content"
>;

const utmOf = (row: UtmColumns): UtmValues =>
  Object.fromEntries(
    UTM_KEYS.map((key) => [key, row[`utm_${key}`] ?? ""]),
  ) as UtmValues;

/** The stored JSON, or nothing at all if it is somehow not an object of strings. */
function extraOf(json: string): ExtraParams {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

const toLink = (row: LinkRow): LinkRecord => ({
  code: row.code,
  title: row.title,
  createdBy: row.created_by,
  baseUrl: row.base_url,
  utm: utmOf(row),
  extra: extraOf(row.extra_params),
  finalUrl: row.final_url,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toPreset = (row: PresetRow): PresetRecord => ({
  id: row.id,
  name: row.name,
  utm: utmOf(row),
  extra: extraOf(row.extra_params),
});

/** A UTM value as stored: empty means "not set", which is NULL. */
const utmColumn = (value: string): string | null => (value === "" ? null : value);

/** Thrown when the tables can't be read; /admin turns this into a setup hint. */
export class LinksUnavailableError extends Error {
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
    throw new LinksUnavailableError(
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
    throw new LinksUnavailableError(
      message,
      "Таблиці посилань ще не створені. Застосуй міграцію: npm run db:migrate:remote (або db:migrate:local для локальної розробки).",
    );
  }
  throw error;
}

const isUniqueViolation = (error: unknown): boolean =>
  /UNIQUE constraint|constraint failed/i.test(
    error instanceof Error ? error.message : String(error),
  );

// --- Links -----------------------------------------------------------------

/** Random codes that collide, or are reserved, are redrawn this many times. */
const RANDOM_CODE_ATTEMPTS = 8;

const INSERT_LINK_SQL = `INSERT INTO links
  (code, title, created_by, base_url,
   utm_source, utm_medium, utm_campaign, utm_term, utm_content,
   extra_params, final_url, created_at, updated_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

export type CreateLinkResult = { ok: true; code: string } | { ok: false; error: "taken" };

/**
 * Saves a new link. A typed code that is already used (live or deleted) comes
 * back as `taken`; a random one is redrawn on collision, a few times.
 */
export async function createLink(input: LinkInput): Promise<CreateLinkResult> {
  const db = database();
  const now = Date.now();

  const insert = (code: string) =>
    db
      .prepare(INSERT_LINK_SQL)
      .bind(
        code,
        input.title,
        input.createdBy,
        input.baseUrl,
        utmColumn(input.utm.source),
        utmColumn(input.utm.medium),
        utmColumn(input.utm.campaign),
        utmColumn(input.utm.term),
        utmColumn(input.utm.content),
        JSON.stringify(input.extra),
        input.finalUrl,
        now,
        now,
      )
      .run();

  try {
    if (input.code !== null) {
      try {
        await insert(input.code);
        return { ok: true, code: input.code };
      } catch (error) {
        if (isUniqueViolation(error)) return { ok: false, error: "taken" };
        throw error;
      }
    }

    for (let attempt = 0; attempt < RANDOM_CODE_ATTEMPTS; attempt++) {
      const code = generateCode(secureRandom);
      if (isReservedCode(code)) continue;
      try {
        await insert(code);
        return { ok: true, code };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    throw new Error("Could not find a free random short code");
  } catch (error) {
    rethrow(error);
  }
}

/** A live link, or null. Deleted links are treated as gone. */
export async function loadLink(code: string): Promise<LinkRecord | null> {
  try {
    const row = await database()
      .prepare("SELECT * FROM links WHERE code = ? AND deleted_at IS NULL")
      .bind(code)
      .first<LinkRow>();
    return row ? toLink(row) : null;
  } catch (error) {
    rethrow(error);
  }
}

/**
 * Where /<code> should send a visitor, or null for the homepage: unknown code,
 * deleted link, or any database failure. Never throws.
 */
export async function resolveLink(code: string): Promise<string | null> {
  try {
    const row = await database()
      .prepare("SELECT final_url FROM links WHERE code = ? AND deleted_at IS NULL")
      .bind(code)
      .first<{ final_url: string }>();
    return row?.final_url ?? null;
  } catch (error) {
    console.error("link read failed", error);
    return null;
  }
}

export interface LinkFilter {
  /** Matched against title, destination URL and code. */
  search: string;
  /** Exact `created_by`; empty = everyone. */
  creator: string;
  /** 1-based. */
  page: number;
  /** Defaults to newest first. */
  sort?: LinkSort;
}

/** How the list is ordered: newest first, most clicks overall, or most clicks in the last 7 days. */
export const LINK_SORTS = ["new", "clicks", "week"] as const;
export type LinkSort = (typeof LINK_SORTS)[number];

export function isLinkSort(value: string | null): value is LinkSort {
  return LINK_SORTS.some((sort) => sort === value);
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface LinkPage {
  links: LinkRecord[];
  total: number;
  page: number;
  pages: number;
}

/**
 * SQLite's LIKE only ignores case for ASCII, so a Ukrainian search term would
 * miss "Афіша" when typed "афіша". Searching the term as typed, lowercased and
 * with a capital first letter covers titles and creator names written the usual way.
 */
function searchVariants(term: string): string[] {
  const lower = term.toLowerCase();
  const capitalized = lower.charAt(0).toUpperCase() + lower.slice(1);
  return [...new Set([term, lower, capitalized])];
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

/** Live links, newest first, filtered and paged. */
export async function listLinks(filter: LinkFilter): Promise<LinkPage> {
  const conditions = ["deleted_at IS NULL"];
  const binds: unknown[] = [];

  const search = filter.search.trim();
  if (search !== "") {
    const variants = searchVariants(search);
    const columns = ["title", "base_url", "code"];
    const clauses = columns.flatMap((column) =>
      variants.map(() => `${column} LIKE ? ESCAPE '\\'`),
    );
    conditions.push(`(${clauses.join(" OR ")})`);
    // One bind per clause, in the same column-major order the clauses were built.
    for (let i = 0; i < columns.length; i++) {
      for (const variant of variants) binds.push(`%${escapeLike(variant)}%`);
    }
  }
  if (filter.creator !== "") {
    conditions.push("created_by = ?");
    binds.push(filter.creator);
  }
  const where = conditions.join(" AND ");

  try {
    const db = database();
    const count = await db
      .prepare(`SELECT COUNT(*) AS total FROM links WHERE ${where}`)
      .bind(...binds)
      .first<{ total: number }>();
    const total = count?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.floor(filter.page) || 1), pages);

    // Fixed strings only, never input. Clicks are counted per link in a
    // subquery (idx_link_clicks_code_ts) so the sort covers every page.
    const sort = filter.sort ?? "new";
    const orderBy =
      sort === "clicks"
        ? "(SELECT COUNT(*) FROM link_clicks WHERE link_clicks.code = links.code) DESC, "
        : sort === "week"
          ? "(SELECT COUNT(*) FROM link_clicks WHERE link_clicks.code = links.code AND link_clicks.ts >= ?) DESC, "
          : "";
    const orderBinds = sort === "week" ? [Date.now() - WEEK_MS] : [];

    const { results } = await db
      .prepare(
        `SELECT * FROM links WHERE ${where}
         ORDER BY ${orderBy}created_at DESC, code ASC LIMIT ? OFFSET ?`,
      )
      .bind(...binds, ...orderBinds, PAGE_SIZE, (page - 1) * PAGE_SIZE)
      .all<LinkRow>();

    return { links: (results ?? []).map(toLink), total, page, pages };
  } catch (error) {
    rethrow(error);
  }
}

/** Everyone who has made a live link, for the creator filter. */
export async function listCreators(): Promise<string[]> {
  try {
    const { results } = await database()
      .prepare(
        "SELECT DISTINCT created_by FROM links WHERE deleted_at IS NULL ORDER BY created_by",
      )
      .all<{ created_by: string }>();
    return (results ?? []).map((row) => row.created_by);
  } catch (error) {
    console.error("link creators read failed", error);
    return [];
  }
}

/**
 * Overwrites what an admin may change. The code, the creator and the creation
 * date are fixed. Returns false when the link is gone.
 */
export async function updateLink(code: string, input: LinkInput): Promise<boolean> {
  try {
    const result = await database()
      .prepare(
        `UPDATE links SET
           title = ?, base_url = ?,
           utm_source = ?, utm_medium = ?, utm_campaign = ?, utm_term = ?, utm_content = ?,
           extra_params = ?, final_url = ?, updated_at = ?
         WHERE code = ? AND deleted_at IS NULL`,
      )
      .bind(
        input.title,
        input.baseUrl,
        utmColumn(input.utm.source),
        utmColumn(input.utm.medium),
        utmColumn(input.utm.campaign),
        utmColumn(input.utm.term),
        utmColumn(input.utm.content),
        JSON.stringify(input.extra),
        input.finalUrl,
        Date.now(),
        code,
      )
      .run();
    return (result.meta?.changes ?? 0) > 0;
  } catch (error) {
    rethrow(error);
  }
}

/**
 * Soft delete: the row and its click history stay, the link stops listing and
 * its address redirects to the homepage. The code is never handed out again.
 */
export async function deleteLink(code: string): Promise<boolean> {
  try {
    const now = Date.now();
    const result = await database()
      .prepare(
        "UPDATE links SET deleted_at = ?, updated_at = ? WHERE code = ? AND deleted_at IS NULL",
      )
      .bind(now, now, code)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  } catch (error) {
    rethrow(error);
  }
}

// --- Presets ---------------------------------------------------------------

export type SavePresetResult = { ok: true } | { ok: false; error: "taken" };

export async function loadPresets(): Promise<PresetRecord[]> {
  try {
    const { results } = await database()
      .prepare("SELECT * FROM link_presets ORDER BY name COLLATE NOCASE")
      .all<PresetRow>();
    return (results ?? []).map(toPreset);
  } catch (error) {
    rethrow(error);
  }
}

export async function loadPreset(id: number): Promise<PresetRecord | null> {
  try {
    const row = await database()
      .prepare("SELECT * FROM link_presets WHERE id = ?")
      .bind(id)
      .first<PresetRow>();
    return row ? toPreset(row) : null;
  } catch (error) {
    rethrow(error);
  }
}

export async function createPreset(input: PresetInput): Promise<SavePresetResult> {
  try {
    const now = Date.now();
    await database()
      .prepare(
        `INSERT INTO link_presets
           (name, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
            extra_params, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.name,
        utmColumn(input.utm.source),
        utmColumn(input.utm.medium),
        utmColumn(input.utm.campaign),
        utmColumn(input.utm.term),
        utmColumn(input.utm.content),
        JSON.stringify(input.extra),
        now,
        now,
      )
      .run();
    return { ok: true };
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "taken" };
    rethrow(error);
  }
}

export async function updatePreset(
  id: number,
  input: PresetInput,
): Promise<SavePresetResult> {
  try {
    await database()
      .prepare(
        `UPDATE link_presets SET
           name = ?, utm_source = ?, utm_medium = ?, utm_campaign = ?,
           utm_term = ?, utm_content = ?, extra_params = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        input.name,
        utmColumn(input.utm.source),
        utmColumn(input.utm.medium),
        utmColumn(input.utm.campaign),
        utmColumn(input.utm.term),
        utmColumn(input.utm.content),
        JSON.stringify(input.extra),
        Date.now(),
        id,
      )
      .run();
    return { ok: true };
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "taken" };
    rethrow(error);
  }
}

/** Hard delete is fine: no link references a preset. */
export async function deletePreset(id: number): Promise<void> {
  try {
    await database().prepare("DELETE FROM link_presets WHERE id = ?").bind(id).run();
  } catch (error) {
    rethrow(error);
  }
}
