import type { NavTab } from "./prefs";

type UsageEvent = NavTab | "settings" | "route_preview" | "route_editor" | "route_save" | "route_generate" | "route_share";

export function countUsage(event: UsageEvent) {
  // Send only the action. Cloudflare supplies the country; the server supplies the date.
  void fetch("/api/usage", {
    method: "POST",
    headers: { "X-Atlas-Event": event },
    credentials: "omit",
    referrerPolicy: "origin",
    keepalive: true,
  }).catch(() => {}); // Offline statistics must never block the editor or video export.
}
