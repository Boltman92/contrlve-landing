import { env } from "cloudflare:workers";
import { POSTER_KEY_PATTERN, posterKey } from "./event-form";

/**
 * Event posters, kept in Workers KV (binding POSTERS) and served from
 * /posters/<key>. Uploaded from /admin/events; never deleted, so an event can
 * never end up pointing at a poster that is gone.
 */

export interface Poster {
  key: string;
  /** File name it was uploaded under, shown in the picker. */
  name: string;
}

interface PosterMetadata {
  name?: string;
}

/** Thrown when KV can't be reached; /admin turns this into a setup hint. */
export class PostersUnavailableError extends Error {
  constructor(
    message: string,
    /** Shown to the operator on the admin page. */
    readonly hint: string,
  ) {
    super(message);
  }
}

function namespace(): KVNamespace {
  const kv = env.POSTERS;
  if (!kv) {
    throw new PostersUnavailableError(
      "KV binding POSTERS is not available",
      'Немає прив\'язки KV з іменем "POSTERS". Перевір kv_namespaces у wrangler.jsonc і передеплой.',
    );
  }
  return kv;
}

export const posterUrl = (key: string) => `/posters/${key}`;

/** Every poster, for the cover picker. */
export async function loadPosters(): Promise<Poster[]> {
  const { keys } = await namespace().list<PosterMetadata>();
  return keys
    .filter((entry) => POSTER_KEY_PATTERN.test(entry.name))
    .map((entry) => ({ key: entry.name, name: entry.metadata?.name ?? entry.name }));
}

/** Stores an already validated poster and returns its key. */
export async function savePoster(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<string> {
  const key = await posterKey(bytes);
  await namespace().put(key, bytes, { metadata: { name } satisfies PosterMetadata });
  return key;
}

export async function loadPosterStream(
  key: string,
): Promise<ReadableStream | null> {
  if (!POSTER_KEY_PATTERN.test(key)) return null;
  return namespace().get(key, "stream");
}
