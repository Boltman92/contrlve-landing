/**
 * The pure half of /admin/links: building the tagged destination, checking
 * destinations and short codes, drawing random codes and reading the link and
 * preset forms. Nothing in here touches a binding, so the tests import it
 * straight into Node, and the form's live preview runs the very same
 * buildFinalUrl in the browser.
 */

export const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const;

export type UtmKey = (typeof UTM_KEYS)[number];

/** The five UTM values; an empty string means "not set". */
export type UtmValues = Record<UtmKey, string>;

/** Extra query parameters beyond the five UTM ones (`ref`, `promo`…). */
export type ExtraParams = Record<string, string>;

/** Query-string name of a UTM field: "source" -> "utm_source". */
export const utmParam = (key: UtmKey): string => `utm_${key}`;

/**
 * Whether a destination is an absolute http(s) address. Anything else
 * (javascript:, ftp:, relative paths, nothing at all) would be a broken or
 * dangerous redirect target.
 */
export function isDestinationUrl(value: string): boolean {
  return parseDestination(value) !== null;
}

function parseDestination(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * The address a short link redirects to: the destination with the UTM and
 * extra parameters merged in.
 *
 * - every parameter already in the destination is kept;
 * - a UTM or extra key that is filled in replaces the same key there;
 * - empty values are skipped, and never wipe what the destination has;
 * - the fragment is kept.
 *
 * Returns null when the destination is not an http(s) address, so the live
 * preview can show "nothing yet" instead of throwing.
 */
export function buildFinalUrl(
  baseUrl: string,
  utm: UtmValues,
  extra: ExtraParams,
): string | null {
  const url = parseDestination(baseUrl.trim());
  if (!url) return null;

  const additions: [string, string][] = [
    ...UTM_KEYS.map((key): [string, string] => [utmParam(key), utm[key]]),
    ...Object.entries(extra),
  ];

  for (const [name, value] of additions) {
    if (value !== "") url.searchParams.set(name, value);
  }
  return url.href;
}

// --- Short codes -----------------------------------------------------------

/**
 * Random codes avoid look-alikes (0 o 1 l i), so a code typed in from a poster
 * is not misread. 23 letters and the digits 2-9.
 */
export const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export const RANDOM_CODE_LENGTH = 6;

export const CUSTOM_CODE_MIN = 3;
export const CUSTOM_CODE_MAX = 40;

/**
 * Names a short link may not take, because they are (or are planned to be)
 * pages or files at the domain root. Fixed routes and public/ files win over
 * the catch-all, so a code with one of these names could never be reached.
 *
 * Keep it in step with src/pages and public/: a test fails when a top-level
 * page or public folder is missing from here. A page added later with the same
 * name as an existing code takes priority, and that code stops working.
 * Anything with a dot is refused by the character check instead.
 */
export const RESERVED_CODES: ReadonlySet<string> = new Set([
  "admin",
  "api",
  "go",
  "l",
  "posters",
  "events",
  "app",
  "login",
  "logout",
  "sitemap",
  "robots",
  "favicon",
  "mortal-combat",
  "about",
  "tickets",
  "merch",
  "shop",
  "contact",
]);

/**
 * Whether a path segment could be a stored code at all (lowercase already).
 * The catch-all route uses it to turn junk paths away without a database read.
 */
export function isCodeShape(code: string): boolean {
  return (
    code.length >= CUSTOM_CODE_MIN &&
    code.length <= CUSTOM_CODE_MAX &&
    /^[a-z0-9-]+$/.test(code)
  );
}

export function isReservedCode(code: string): boolean {
  return RESERVED_CODES.has(code.toLowerCase());
}

export type CodeProblem = "length" | "chars" | "edge" | "reserved";

export type NormalizedCode =
  | { ok: true; code: string }
  | { ok: false; reason: CodeProblem; error: string };

/**
 * Checks a code typed by a person and returns it in the form it is stored
 * (lowercase). Case is folded before anything else is checked, so `K3F9X` and
 * `k3f9x` are the same code.
 */
export function normalizeCode(input: string): NormalizedCode {
  const code = input.trim().toLowerCase();

  if (code.length < CUSTOM_CODE_MIN || code.length > CUSTOM_CODE_MAX) {
    return {
      ok: false,
      reason: "length",
      error: `Код має бути від ${CUSTOM_CODE_MIN} до ${CUSTOM_CODE_MAX} символів.`,
    };
  }
  if (!/^[a-z0-9-]+$/.test(code)) {
    return {
      ok: false,
      reason: "chars",
      error: "Лише латинські літери a–z, цифри та дефіс. Без крапок і пробілів.",
    };
  }
  if (code.startsWith("-") || code.endsWith("-")) {
    return {
      ok: false,
      reason: "edge",
      error: "Код не може починатися чи закінчуватися дефісом.",
    };
  }
  if (isReservedCode(code)) {
    return {
      ok: false,
      reason: "reserved",
      error: "Цей код зарезервований сайтом. Обери інший.",
    };
  }
  return { ok: true, code };
}

/**
 * A float in [0, 1) from the platform's secure generator. Passed to
 * generateCode in production; tests pass a seeded source instead.
 */
export function secureRandom(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

/** One random code. The caller still has to check it is free and not reserved. */
export function generateCode(random: () => number): string {
  let code = "";
  for (let i = 0; i < RANDOM_CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return code;
}

// --- Forms -----------------------------------------------------------------

export const MAX_EXTRA_ROWS = 20;

/** One key/value row of the extra-parameters list, as typed. */
export interface ExtraRow {
  key: string;
  value: string;
}

/**
 * What a short link is, as the admin form describes it. `finalUrl` is rebuilt
 * here from the parts; whatever preview the browser showed is never trusted.
 */
export interface LinkInput {
  title: string;
  createdBy: string;
  baseUrl: string;
  utm: UtmValues;
  extra: ExtraParams;
  /** The code the person asked for, normalized; null = draw a random one. */
  code: string | null;
  finalUrl: string;
}

/** The raw strings, so a rejected form comes back exactly as it was typed. */
export interface LinkFormValues {
  title: string;
  createdBy: string;
  url: string;
  utm: UtmValues;
  extra: ExtraRow[];
  code: string;
}

export type LinkFormErrors = Partial<
  Record<"title" | "createdBy" | "url" | "code" | "extra", string>
>;

export type ParsedLinkForm =
  | { ok: true; values: LinkFormValues; input: LinkInput }
  | { ok: false; values: LinkFormValues; errors: LinkFormErrors };

/** A reusable set of UTM values and extra parameters. Links never reference one. */
export interface PresetInput {
  name: string;
  utm: UtmValues;
  extra: ExtraParams;
}

export interface PresetFormValues {
  name: string;
  utm: UtmValues;
  extra: ExtraRow[];
}

export type PresetFormErrors = Partial<Record<"name" | "extra", string>>;

export type ParsedPresetForm =
  | { ok: true; values: PresetFormValues; input: PresetInput }
  | { ok: false; values: PresetFormValues; errors: PresetFormErrors };

/** Raw field, capped in length but not trimmed. */
const raw = (form: FormData, name: string, max: number): string =>
  String(form.get(name) ?? "").slice(0, max);

function readUtm(form: FormData): UtmValues {
  return Object.fromEntries(
    UTM_KEYS.map((key) => [key, raw(form, utmParam(key), 120)]),
  ) as UtmValues;
}

const trimUtm = (utm: UtmValues): UtmValues =>
  Object.fromEntries(
    UTM_KEYS.map((key) => [key, utm[key].trim()]),
  ) as UtmValues;

/** Rows come in as parallel `extra_key` / `extra_value` fields; fully blank rows are padding. */
function readExtraRows(form: FormData): ExtraRow[] {
  const keys = form.getAll("extra_key").map(String);
  const values = form.getAll("extra_value").map(String);
  const rows: ExtraRow[] = [];
  for (let i = 0; i < Math.max(keys.length, values.length); i++) {
    const row = {
      key: (keys[i] ?? "").slice(0, 60),
      value: (values[i] ?? "").slice(0, 500),
    };
    if (row.key.trim() === "" && row.value.trim() === "") continue;
    rows.push(row);
  }
  return rows.slice(0, MAX_EXTRA_ROWS);
}

const UTM_PARAMS: ReadonlySet<string> = new Set(UTM_KEYS.map(utmParam));

/** Extra rows as a parameter map, or the reason they are refused. */
function parseExtra(
  rows: ExtraRow[],
): { ok: true; extra: ExtraParams } | { ok: false; error: string } {
  const extra: ExtraParams = {};
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    const value = row.value.trim();

    if (key === "") {
      return { ok: false, error: "Додатковий параметр без назви: впиши назву або прибери рядок." };
    }
    if (!/^[^\s&=#?%]+$/.test(key)) {
      return {
        ok: false,
        error: `Назва параметра «${key}» містить пробіл або один із символів & = # ? %.`,
      };
    }
    if (UTM_PARAMS.has(key)) {
      return { ok: false, error: `${key} заповнюється у полях UTM, а не тут.` };
    }
    if (seen.has(key)) {
      return { ok: false, error: `Параметр «${key}» повторюється.` };
    }
    seen.add(key);
    // A key with no value is skipped, like any other empty field.
    if (value !== "") extra[key] = value;
  }
  return { ok: true, extra };
}

/**
 * The final URL as far as the form has got, for the live preview: the same
 * merge the server runs on save, but tolerant. Rows the server would reject
 * (no key, odd characters, a utm_ key) are left out instead of reported, and
 * a destination that is not an http(s) address gives null.
 */
export function previewFinalUrl(
  baseUrl: string,
  utm: UtmValues,
  rows: ExtraRow[],
): string | null {
  const extra: ExtraParams = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key === "" || !/^[^\s&=#?%]+$/.test(key) || UTM_PARAMS.has(key)) continue;
    extra[key] = row.value.trim();
  }
  return buildFinalUrl(baseUrl, trimUtm(utm), extra);
}

/**
 * Reads the create/edit form. Fields: title, created_by, url, utm_source …
 * utm_content, repeated extra_key / extra_value pairs, and code (create only).
 * When editing, the code is fixed and created-by was set once at creation, so
 * neither is read.
 */
export function parseLinkForm(
  form: FormData,
  options: { editing: boolean },
): ParsedLinkForm {
  const values: LinkFormValues = {
    title: raw(form, "title", 120),
    createdBy: raw(form, "created_by", 60),
    url: raw(form, "url", 2048),
    utm: readUtm(form),
    extra: readExtraRows(form),
    code: raw(form, "code", 100),
  };

  const errors: LinkFormErrors = {};
  const title = values.title.trim();
  const createdBy = values.createdBy.trim();
  const baseUrl = values.url.trim();

  if (!title) errors.title = "Вкажи назву, щоб потім знайти посилання у списку.";
  if (!options.editing && !createdBy) errors.createdBy = "Вкажи, хто створює посилання.";
  if (!isDestinationUrl(baseUrl)) {
    errors.url = "Потрібне повне посилання, що починається з https:// або http://";
  }

  let code: string | null = null;
  if (!options.editing && values.code.trim() !== "") {
    const normalized = normalizeCode(values.code);
    if (normalized.ok) code = normalized.code;
    else errors.code = normalized.error;
  }

  const extra = parseExtra(values.extra);
  if (!extra.ok) errors.extra = extra.error;

  if (Object.keys(errors).length > 0 || !extra.ok) {
    return { ok: false, values, errors };
  }

  const utm = trimUtm(values.utm);
  const finalUrl = buildFinalUrl(baseUrl, utm, extra.extra);
  if (finalUrl === null) {
    // Unreachable while isDestinationUrl and buildFinalUrl agree; kept so the
    // two can never silently drift apart.
    return { ok: false, values, errors: { url: "Некоректне посилання." } };
  }

  return {
    ok: true,
    values,
    input: { title, createdBy, baseUrl, utm, extra: extra.extra, code, finalUrl },
  };
}

/** Reads the preset form: name, utm_* fields and extra_key / extra_value pairs. */
export function parsePresetForm(form: FormData): ParsedPresetForm {
  const values: PresetFormValues = {
    name: raw(form, "name", 60),
    utm: readUtm(form),
    extra: readExtraRows(form),
  };

  const errors: PresetFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = "Вкажи назву набору.";

  const extra = parseExtra(values.extra);
  if (!extra.ok) errors.extra = extra.error;

  if (Object.keys(errors).length > 0 || !extra.ok) {
    return { ok: false, values, errors };
  }

  return {
    ok: true,
    values,
    input: { name, utm: trimUtm(values.utm), extra: extra.extra },
  };
}
