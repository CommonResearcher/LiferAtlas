// Local sessions use an isolated SQLite database, never the production D1 binding.
import { mkdirSync } from "node:fs";
import { validEvent, schema, increment } from "./functions/api/usage.js";

export function localUsage() {
  return {
    name: "local-usage",
    async configureServer(server) {
      const { DatabaseSync } = await import("node:sqlite");
      mkdirSync(".wrangler", { recursive: true });
      const db = new DatabaseSync(".wrangler/usage-local.sqlite");
      db.exec(schema);
      const count = db.prepare(increment);
      server.httpServer?.once("close", () => db.close());
      server.middlewares.use("/api/usage", (req, res) => {
        const event = req.headers["x-atlas-event"];
        const origin = (req.socket.encrypted ? "https://" : "http://") + req.headers.host;
        if (!validEvent(req.method, req.headers.origin, origin, event)) {
          res.writeHead(400).end();
          return;
        }
        count.run("XX", event);
        res.writeHead(204).end();
      });
    },
  };
}
