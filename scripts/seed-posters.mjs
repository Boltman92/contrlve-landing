// Copies the posters in scripts/posters/ into the POSTERS KV namespace, under
// the same content-hash keys an upload from /admin/events would get, so they
// show up in the cover picker. Safe to re-run: a key always means the same file.
//
//   npm run posters:seed -- --local    # wrangler dev / astro dev state
//   npm run posters:seed -- --remote   # production
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { posterKey, posterProblem } from "../src/lib/event-form.ts";

const target = process.argv.find((arg) => arg === "--local" || arg === "--remote");
if (!target) {
  console.error("Pass --local or --remote.");
  process.exit(1);
}

const dir = fileURLToPath(new URL("posters/", import.meta.url));

for (const name of readdirSync(dir).filter((file) => file.endsWith(".webp"))) {
  const path = dir + name;
  const bytes = new Uint8Array(readFileSync(path));

  // Held to the same rule as an upload.
  const problem = posterProblem(bytes.byteLength, bytes);
  if (problem) {
    console.error(`${name}: ${problem}`);
    process.exit(1);
  }

  const key = await posterKey(bytes);
  execFileSync(
    "npx",
    [
      "wrangler", "kv", "key", "put", key,
      "--binding", "POSTERS",
      "--path", path,
      "--metadata", JSON.stringify({ name }),
      target,
    ],
    { stdio: "inherit" },
  );
  console.log(`${name} -> ${key}`);
}
