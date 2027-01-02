import { routePhoto } from "./functions/api/route-photo.js";
import { localUsage } from "./usage-dev.mjs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), localUsage(), {
    name: "local-route-photo",
    configureServer(server) {
      server.middlewares.use("/api/route-photo", async (req, res) => {
        try {
          const result = await routePhoto(new URL(req.url ?? "/", "http://localhost").searchParams.get("id"));
          res.writeHead(result.status, Object.fromEntries(result.headers)).end(new Uint8Array(await result.arrayBuffer()));
        } catch {
          res.writeHead(502).end();
        }
      });
    },
  }],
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
