const events = new Set([
  "guide", "list", "stickers", "map", "routes", "timeline", "settings",
  "route_preview", "route_editor", "route_save", "route_generate", "route_share",
]);

export const schema = `CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT NOT NULL, country TEXT NOT NULL, event TEXT NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY (day, country, event)
) WITHOUT ROWID`;

export const increment = `INSERT INTO usage_daily (day, country, event, count)
  VALUES (date('now', '+9 hours'), ?, ?, 1)
  ON CONFLICT (day, country, event) DO UPDATE SET count = count + 1`;

export function validEvent(method, origin, expectedOrigin, event) {
  return method === "POST" && origin === expectedOrigin && events.has(event);
}

export async function onRequest({ request, env }) {
  const event = request.headers.get("X-Atlas-Event");
  if (!validEvent(request.method, request.headers.get("Origin"), new URL(request.url).origin, event)) {
    return new Response(null, { status: 400 });
  }
  if (!env.USAGE_DB) return new Response(null, { status: 503 });
  const code = request.cf?.country;
  const country = /^[A-Z]{2}$/.test(code) ? code : "XX";
  const db = env.USAGE_DB;
  try {
    await db.prepare(increment).bind(country, event).run();
  } catch (error) {
    if (!String(error).includes("no such table: usage_daily")) throw error;
    await db.prepare(schema).run();
    await db.prepare(increment).bind(country, event).run();
  }
  return new Response(null, { status: 204 });
}
