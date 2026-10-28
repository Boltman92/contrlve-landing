import type { APIContext } from "astro";
import { loadPosterStream } from "../../lib/posters";

export const prerender = false;

/**
 * Event poster from KV. Keys are content hashes, so a key always means the
 * same bytes and the response can be cached for good.
 */
export async function GET(context: APIContext): Promise<Response> {
  const stream = await loadPosterStream(context.params.key ?? "").catch(
    (error) => {
      console.error("poster read failed", error);
      return null;
    },
  );
  if (!stream) return new Response("Not Found", { status: 404 });

  return new Response(stream, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
