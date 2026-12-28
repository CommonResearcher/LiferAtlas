import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks: {
          leaflet: ["leaflet"],
          "species-index": ["./src/data/species-index.json"],
          "species-taxonomy": ["./src/data/species-taxonomy.json"],
          "species-stickers": ["./src/data/species-stickers.json"],
          "species-sizes": ["./src/data/species-sizes.json"],
        },
      },
    },
  },
});
