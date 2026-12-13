import type { APIContext } from "astro";
import { trackLinkClick } from "../lib/analytics";
import { resolveLink } from "../lib/links";

export const prerender = false;

/** Same shape normalizeCode accepts, checked here so junk paths never reach the database. */
const CODE_SHAPE = /^[a-z0-9-]{3,40}$/;

/**
 * Short links: contrlve.com.ua/<code> -> the stored destination, UTM tags
 * included.
 *
 * Every fixed page and every file in public/ has priority over this route, so
 * `/events`, `/admin/...`, `/robots.txt` and the rest keep working; the codes
 * that would clash with them are kept out of RESERVED_CODES in link-form.ts.
 * As a side effect every other single-segment path (typos, scanners probing
 * /wp-admin) now lands on the homepage instead of the platform's 404. That is
 * intended.
 *
 * The destination is read from the links table, never from the query string,
 * so this cannot be used as an open redirect.
 */
export async function GET(context: APIContext): Promise<Response> {
  const home = new URL("/", context.url).href;

  const code = (context.params.code ?? "").toLowerCase();
  if (!CODE_SHAPE.test(code)) return redirect(home);

  // Deleted, unknown and any database failure all come back as null.
  const destination = await resolveLink(code);
  if (destination === null) return redirect(home);

  trackLinkClick(context, code);
  return redirect(destination);
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      // Temporary and never cached, so an edit takes effect at once and every
      // click reaches the Worker to be counted.
      "Cache-Control": "no-store",
    },
  });
}
