import type { APIContext } from "astro";
import { trackHit } from "../../lib/analytics";
import { loadEventSafe } from "../../lib/events";

export const prerender = false;

/**
 * Tracked ticket redirect: /go/<event-slug> -> the event's external URL.
 *
 * The destination is resolved from the events table, never from the query
 * string, so this cannot be used as an open redirect.
 */
export async function GET(context: APIContext): Promise<Response> {
  const { event: eventSlug } = context.params;

  const fallback = new URL("/events", context.url).href;
  if (!eventSlug) return redirect(fallback);

  // An event hidden from /admin/events has no card on /events, so the link
  // that used to reach it stops working too — otherwise hiding an event would
  // still leave the payment page one shared link away. Any database failure
  // lands on the list as well.
  const event = await loadEventSafe(eventSlug);
  if (!event || event.hidden) return redirect(fallback);

  trackHit(context, { kind: "click", eventSlug });

  return redirect(event.url);
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      // Never let a CDN or the browser cache the hop, or repeat clicks go uncounted.
      "Cache-Control": "no-store",
    },
  });
}
