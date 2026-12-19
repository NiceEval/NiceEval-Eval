import { defineConfig } from "astro/config";
import react from "@astrojs/react";

export default defineConfig({
  site: "https://niceeval.com",
  output: "static",
  trailingSlash: "ignore",
  build: {
    assets: "niceeval-eval/_astro",
  },
  integrations: [react()],
  vite: {
    ssr: {
      external: ["niceeval", "niceeval/inspection/host", "niceeval/inspection"],
    },
    build: {
      rollupOptions: {
        external: [/^niceeval(?:\/|$)/],
      },
    },
  },
});
