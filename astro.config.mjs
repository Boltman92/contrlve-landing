// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import sitemap from "@astrojs/sitemap";

// https://astro.build/config
export default defineConfig({
  site: "https://contrlve.com.ua",
  adapter: cloudflare({
    // Build-time sharp optimization for prerendered pages, and no dependency on
    // Cloudflare Images being enabled for the account. Event posters do not go
    // through this: they are uploaded to KV and served as-is from /posters/.
    imageService: "compile",
  }),
  integrations: [
    sitemap({
      // On-demand routes are still enumerated in server mode, so the admin
      // dashboard and the tracked ticket redirects have to be excluded here as
      // well as in robots.txt.
      filter: (page) => !/\/(admin|go)(\/|$)/.test(new URL(page).pathname),
    }),
  ],
  devToolbar: {
    enabled: false,
  },
  outDir: "./dist",
});
