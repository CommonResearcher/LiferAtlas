import type { RouteEdits } from "./route-engine";

export type RouteHistory = {
  past: RouteEdits[];
  present: RouteEdits;
  future: RouteEdits[];
};

export type RouteChange = "undo" | "redo" | ((current: RouteEdits) => RouteEdits);

export function updateRouteHistory(state: RouteHistory, change: RouteChange): RouteHistory {
  const { past, present, future } = state;
  if (change === "undo") {
    if (!past.length) return state;
    return { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] };
  }
  if (change === "redo") {
    if (!future.length) return state;
    return { past: [...past, present], present: future[0], future: future.slice(1) };
  }
  const next = change(present);
  if (JSON.stringify(next) === JSON.stringify(present)) return state;
  return { past: [...past.slice(-49), present], present: next, future: [] };
}
