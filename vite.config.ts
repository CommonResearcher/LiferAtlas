import { localUsage } from "./usage-dev.mjs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), localUsage()],
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks: {
          leaflet: ["leaflet"],
          "species-index": ["bird-taxonomy/data/species-index.json"],
          "species-taxonomy": ["bird-taxonomy/data/species-taxonomy.json"],
          "species-stickers": ["bird-taxonomy/data/species-stickers.json"],
          "species-sizes": ["bird-taxonomy/data/species-sizes.json"],
        },
      },
    },
  },
});
