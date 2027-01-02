import { toPacificLon } from "./map-styles";
import { haversineKm, type RouteDetailMode } from "./regions-kr";
import type { RouteEvent, RoutePoint, RouteStory, SceneRole } from "./route-engine";

export type CameraState = {
  lat: number;
  pacLon: number;
  zoom: number;
};

export type RouteSafeFrame = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type TimedEvent = {
  ev: RouteEvent;
  startMs: number;
  endMs: number;
  targetZoom: number;
};

export function sampleRoutePhoto(plan: PlaybackPlan, elapsedMs: number, durationSec: number) {
  const cues = plan.photoCues;
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (cues[mid].atMs <= elapsedMs) low = mid + 1;
    else high = mid;
  }
  const cue = cues[low - 1];
  if (!cue?.photo) return null;
  const remainingMs = cue.atMs + durationSec * 1000 - elapsedMs;
  if (remainingMs <= 0) return null;
  return { ...cue.photo, opacity: easeInOutCubic(Math.min(1, remainingMs / 300)) };
}

export type PlaybackPlan = {
  totalMs: number;
  introMs: number;
  revealMs: number;
  finaleZoomMs: number;
  holdMs: number;
  timedEvents: TimedEvent[];
  photoCues: { atMs: number; photo: RouteEvent["activePhoto"] }[];
  overview: CameraState;
  staticOverview: CameraState;
  samples: CameraState[];
  sampleStepMs: number;
};

const MAX_MERC_LAT = 85.05112878;

export function clampMercLat(lat: number): number {
  return Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat));
}

export function lonToMercX(pacLon: number): number {
  return (pacLon + 180) / 360;
}

export function mercXToLon(mx: number): number {
  return mx * 360 - 180;
}

export function latToMercY(lat: number): number {
  const clamped = clampMercLat(lat);
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

export function mercYToLat(my: number): number {
  const n = Math.PI - 2 * Math.PI * my;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function easeInOutCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function easeOutQuad(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) * (1 - u);
}

export function easeOutCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3);
}

export function easeInOutSine(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * u) - 1) / 2;
}

/**
 * Flight/transit arcs use a gentle blended sine ease so takeoff & landing stay responsive
 * without stalling at the ends; local hops use smooth ease-out-quad.
 */
export function easeEventProgress(ev: RouteEvent, rawU: number): number {
  const u = Math.max(0, Math.min(1, rawU));
  if (ev.sceneRole === "transit-out" || ev.sceneRole === "transit-back" || ev.isAir || ev.distKm > 400) {
    return 0.28 * u + 0.72 * easeInOutSine(u);
  }
  return easeOutQuad(u);
}

export function sliceCoordsProgress(
  coords: [number, number][],
  progress: number,
): { pts: [number, number][]; head: [number, number]; prev: [number, number] } {
  if (!coords.length) {
    return { pts: [], head: [36.3, 127.8], prev: [36.3, 127.8] };
  }
  if (coords.length === 1 || progress <= 0) {
    return { pts: [coords[0]], head: coords[0], prev: coords[0] };
  }
  if (progress >= 1) {
    return {
      pts: coords,
      head: coords[coords.length - 1],
      prev: coords[Math.max(0, coords.length - 2)],
    };
  }
  const totalSegs = coords.length - 1;
  const exact = progress * totalSegs;
  const lastFull = Math.floor(exact);
  const frac = exact - lastFull;
  const pts = coords.slice(0, lastFull + 1);
  const a = coords[lastFull];
  const b = coords[Math.min(totalSegs, lastFull + 1)];
  const head: [number, number] = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
  if (frac > 0.0001) pts.push(head);
  return { pts, head, prev: a };
}

function fitCameraToPoints(
  points: [number, number][],
  logicalW: number,
  logicalH: number,
  opts?: {
    padX?: number;
    padY?: number;
    centerYRatio?: number;
    safeFrame?: RouteSafeFrame;
    minZoom?: number;
    maxZoom?: number;
    minSpan?: number;
    fallback?: CameraState;
  },
): CameraState {
  let minMx = Infinity;
  let maxMx = -Infinity;
  let minMy = Infinity;
  let maxMy = -Infinity;
  for (const [lat, pacLon] of points) {
    const mx = lonToMercX(pacLon);
    const my = latToMercY(lat);
    if (!Number.isFinite(mx) || !Number.isFinite(my)) continue;
    if (mx < minMx) minMx = mx;
    if (mx > maxMx) maxMx = mx;
    if (my < minMy) minMy = my;
    if (my > maxMy) maxMy = my;
  }
  if (!Number.isFinite(minMx)) {
    return opts?.fallback ?? { lat: 36.3, pacLon: 127.8, zoom: 6.4 };
  }
  const centerMx = (minMx + maxMx) / 2;
  const centerMy = (minMy + maxMy) / 2;
  const minSpan = opts?.minSpan ?? 0.004;
  const spanX = Math.max(minSpan, maxMx - minMx);
  const spanY = Math.max(minSpan, maxMy - minMy);
  const sf = opts?.safeFrame;
  const frameW = sf ? Math.max(40, sf.right - sf.left) : logicalW;
  const frameH = sf ? Math.max(40, sf.bottom - sf.top) : logicalH;
  const availW = frameW * (opts?.padX ?? (sf ? 0.86 : 0.72));
  const availH = frameH * (opts?.padY ?? (sf ? 0.84 : 0.46));
  const zoomX = Math.log2(availW / (spanX * 256));
  const zoomY = Math.log2(availH / (spanY * 256));
  const minZ = opts?.minZoom ?? 0.9;
  const maxZ = opts?.maxZoom ?? 9.2;
  const zoom = Math.max(minZ, Math.min(maxZ, Math.min(zoomX, zoomY)));
  const worldPx = 256 * Math.pow(2, zoom);
  const targetCenterX = sf ? (sf.left + sf.right) / 2 : logicalW * 0.5;
  const targetCenterY = sf ? (sf.top + sf.bottom) / 2 : logicalH * (opts?.centerYRatio ?? 0.5);
  const shiftRightPx = targetCenterX - logicalW / 2;
  const shiftDownPx = targetCenterY - logicalH / 2;
  const shiftedMx = centerMx - shiftRightPx / worldPx;
  const shiftedMy = Math.max(0.02, Math.min(0.98, centerMy - shiftDownPx / worldPx));
  return {
    lat: mercYToLat(shiftedMy),
    pacLon: mercXToLon(shiftedMx),
    zoom,
  };
}

function interpolateCam(a: CameraState, b: CameraState, t: number): CameraState {
  const u = easeInOutCubic(t);
  const ax = lonToMercX(a.pacLon);
  const ay = latToMercY(a.lat);
  const bx = lonToMercX(b.pacLon);
  const by = latToMercY(b.lat);
  return {
    lat: mercYToLat(ay + (by - ay) * u),
    pacLon: mercXToLon(ax + (bx - ax) * u),
    zoom: a.zoom + (b.zoom - a.zoom) * u,
  };
}

function eventSceneRole(ev: RouteEvent): SceneRole {
  if (ev.sceneRole) return ev.sceneRole;
  if (ev.stop?.isOverseas) return "overseas-local";
  return "korea";
}

/**
 * Scene-based playback plan with 4 roles:
 *   korea          -> calm Korea overview
 *   transit-out    -> outbound arc framing (home -> first overseas stop)
 *   overseas-local -> zoomed-in local overseas trip framing (excluding Korea)
 *   transit-back   -> return arc framing (last overseas stop -> home)
 *
 * Explicit camera transitions sit between scenes so routes start drawing
 * only AFTER the camera arrives. Finale overview reserves vertical space
 * for the letterbox title/summary poster.
 */
export function buildPlaybackPlan(
  story: RouteStory,
  home: RoutePoint | null,
  durationSec: number,
  logicalW = 360,
  logicalH = 640,
  detailMode: RouteDetailMode = "detailed",
  safeFrame?: RouteSafeFrame,
): PlaybackPlan {
  const clampedSec = Math.max(3, Math.min(120, Math.round(durationSec)));
  const totalMs = clampedSec * 1000;
  const introMs = Math.min(220, Math.round(totalMs * 0.02));
  const finaleZoomMs = Math.max(650, Math.min(1300, Math.round(totalMs * 0.09)));
  const holdMs = Math.max(1000, Math.min(1700, Math.round(totalMs * 0.11)));
  const revealMs = Math.max(700, totalMs - introMs - finaleZoomMs - holdMs);

  const events = story.events;

  // Overall finale camera with top/bottom letterbox breathing room
  const allPts: [number, number][] = [];
  if (home) allPts.push([home.lat, toPacificLon(home.lon)]);
  for (const s of story.stops) {
    if (s.isHomeRegion) continue;
    allPts.push([s.lat, toPacificLon(s.lon)]);
  }
  for (const ev of events) {
    if (ev.kind !== "arc") continue;
    for (const pt of ev.coords) allPts.push(pt);
  }
  const overview = fitCameraToPoints(allPts, logicalW, logicalH, {
    padX: 0.80,
    padY: 0.38,
    centerYRatio: 0.49,
    minZoom: 0.85,
    maxZoom: 9.0,
    fallback: { lat: home?.lat ?? 36.3, pacLon: toPacificLon(home?.lon ?? 127.8), zoom: 6.4 },
  });

  const staticOverview = safeFrame
    ? fitCameraToPoints(allPts, logicalW, logicalH, {
        safeFrame,
        padX: 0.86,
        padY: 0.84,
        minZoom: 0.85,
        maxZoom: 9.0,
        fallback: overview,
      })
    : overview;

  // Korea overview camera (framed inside the unobstructed region clear of top HUD and bottom photo area)
  const krPts: [number, number][] = [];
  if (home) krPts.push([home.lat, toPacificLon(home.lon)]);
  for (const s of story.stops) {
    if (s.isKorea && !s.isHomeRegion) krPts.push([s.lat, toPacificLon(s.lon)]);
  }
  for (const ev of events) {
    if (ev.kind === "arc" && eventSceneRole(ev) === "korea") {
      for (const pt of ev.coords) krPts.push(pt);
    }
  }
  const koreaOverview = fitCameraToPoints(krPts, logicalW, logicalH, {
    safeFrame,
    padX: safeFrame ? 0.86 : 0.70,
    padY: safeFrame ? 0.84 : 0.46,
    centerYRatio: 0.535,
    minZoom: safeFrame ? 4.0 : 5.5,
    maxZoom: 7.2,
    fallback: { lat: 36.35, pacLon: 127.85, zoom: 6.3 },
  });

  // Group contiguous events by SceneRole
  type Scene = {
    role: SceneRole;
    events: RouteEvent[];
    cam: CameraState;
    transStartMs: number;
    drawStartMs: number;
    endMs: number;
  };

  const rawScenes: Scene[] = [];
  for (const ev of events) {
    const role = eventSceneRole(ev);
    const prev = rawScenes[rawScenes.length - 1];
    if (prev && prev.role === role) {
      prev.events.push(ev);
    } else {
      rawScenes.push({
        role,
        events: [ev],
        cam: koreaOverview,
        transStartMs: introMs,
        drawStartMs: introMs,
        endMs: introMs,
      });
    }
  }

  // Split long overseas blocks into regional sub-scenes (e.g. Anchorage/Kenai, Denali/Fairbanks, Nome, Unalaska, St. Paul)
  const isDenseLocalCluster = (evs: RouteEvent[]) => {
    if (evs.length < 3) return false;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const ev of evs) {
      const lat = ev.stop?.lat ?? ev.to.lat;
      const lon = ev.stop?.lon ?? ev.to.lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
    if (!Number.isFinite(minLat)) return false;
    return haversineKm(minLat, minLon, maxLat, maxLon) < 120;
  };

  const makeScene = (role: SceneRole, evs: RouteEvent[]): Scene => ({
    role,
    events: evs,
    cam: koreaOverview,
    transStartMs: introMs,
    drawStartMs: introMs,
    endMs: introMs,
  });

  const scenes: Scene[] = [];
  for (const rs of rawScenes) {
    if (rs.role !== "overseas-local" || rs.events.length <= 1) {
      scenes.push(rs);
      continue;
    }
    const hardSplitKm = detailMode === "detailed" ? 145 : 320;
    const softSplitKm = detailMode === "detailed" ? 95 : 220;
    const splitAt = new Set<number>();
    for (let i = 1; i < rs.events.length; i++) {
      const ev = rs.events[i];
      if (ev.kind !== "arc") continue;
      if (ev.distKm > hardSplitKm) {
        splitAt.add(i);
      } else if (ev.distKm > softSplitKm) {
        let prevStart = i - 1;
        while (prevStart > 0 && !(rs.events[prevStart].kind === "arc" && rs.events[prevStart].distKm > softSplitKm)) {
          prevStart--;
        }
        let nextEnd = i + 1;
        while (nextEnd < rs.events.length && !(rs.events[nextEnd].kind === "arc" && rs.events[nextEnd].distKm > softSplitKm)) {
          nextEnd++;
        }
        const beforeSlice = rs.events.slice(prevStart, i);
        const afterSlice = rs.events.slice(i + 1, nextEnd);
        if (isDenseLocalCluster(beforeSlice) || isDenseLocalCluster(afterSlice)) {
          splitAt.add(i);
        }
      }
    }

    if (splitAt.size === 0) {
      scenes.push(rs);
      continue;
    }

    let chunk: RouteEvent[] = [];
    for (let i = 0; i < rs.events.length; i++) {
      const ev = rs.events[i];
      if (splitAt.has(i)) {
        if (chunk.length > 0) {
          scenes.push(makeScene("overseas-local", chunk));
          chunk = [];
        }
        scenes.push(makeScene("transit-out", [ev]));
      } else {
        chunk.push(ev);
      }
    }
    if (chunk.length > 0) {
      scenes.push(makeScene("overseas-local", chunk));
    }
  }

  // Absorb ONLY genuine brief layovers (e.g. Seattle / Salt Lake / JFK <= 1 day & <= 2 checklists & <= 15 sp.)
  // so major single-cluster birding islands (e.g. St. Paul Island) keep their own close-up scene!
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    if (s.role !== "overseas-local" || s.events.length !== 1) continue;
    const stop = s.events[0].stop;
    const isBriefLayover =
      !stop || ((stop.stayDays ?? 1) <= 1 && (stop.checklistCount ?? 0) <= 2 && (stop.speciesCount ?? 0) <= 15);
    if (!isBriefLayover) continue;
    const prevRole = i > 0 ? scenes[i - 1].role : null;
    const nextRole = i < scenes.length - 1 ? scenes[i + 1].role : null;
    const isTransit = (r: SceneRole | null) => r === "transit-out" || r === "transit-back";
    if (isTransit(prevRole) || isTransit(nextRole)) {
      s.role = "transit-out";
    }
  }

  for (const scene of scenes) {
    if (scene.role === "korea") {
      scene.cam = koreaOverview;
    } else if (scene.role === "overseas-local") {
      // Frame strictly around local stops (exclude long incoming transit arcs so islands & sub-regions zoom in cleanly!)
      const pts: [number, number][] = [];
      for (let ei = 0; ei < scene.events.length; ei++) {
        const ev = scene.events[ei];
        if (ev.stop) {
          pts.push([ev.stop.lat, toPacificLon(ev.stop.lon)]);
        } else {
          pts.push([ev.to.lat, toPacificLon(ev.to.lon)]);
        }
        if (ei > 0 || ev.distKm <= 80) {
          for (const pt of ev.coords) pts.push(pt);
        }
      }
      scene.cam = fitCameraToPoints(pts, logicalW, logicalH, {
        safeFrame,
        padX: safeFrame ? 0.84 : 0.68,
        padY: safeFrame ? 0.82 : 0.46,
        centerYRatio: 0.535,
        minZoom: 2.2,
        maxZoom: detailMode === "detailed" ? 11.8 : 9.6,
        minSpan: detailMode === "detailed" ? 0.0006 : 0.002,
        fallback: staticOverview,
      });
    } else {
      // transit-out / transit-back: frame the entire long-haul arc
      const pts: [number, number][] = [];
      for (const ev of scene.events) {
        for (const pt of ev.coords) pts.push(pt);
        pts.push([ev.from.lat, toPacificLon(ev.from.lon)]);
        pts.push([ev.to.lat, toPacificLon(ev.to.lon)]);
      }
      scene.cam = fitCameraToPoints(pts, logicalW, logicalH, {
        safeFrame,
        padX: safeFrame ? 0.86 : 0.74,
        padY: safeFrame ? 0.84 : 0.48,
        centerYRatio: 0.525,
        minZoom: 0.95,
        maxZoom: 6.2,
        fallback: staticOverview,
      });
    }
  }

  // Transit scenes (long flights) track smoothly from departure -> destination, so they need
  // NO separate jump-to-midpoint transition before/after them!
  const isTransitRole = (role: SceneRole) => role === "transit-out" || role === "transit-back";
  const needsTransBefore = scenes.map((s, si) => {
    if (si === 0) return false;
    const prev = scenes[si - 1];
    if (isTransitRole(s.role) || isTransitRole(prev.role)) return false;
    return true;
  });
  const transCount = needsTransBefore.filter(Boolean).length;
  const rawPerTrans = transCount > 0 ? Math.min(360, Math.max(160, Math.round((revealMs * 0.22) / transCount))) : 0;
  const totalTransMs = transCount > 0 ? Math.min(revealMs * 0.28, rawPerTrans * transCount) : 0;
  const perTransMs = transCount > 0 ? totalTransMs / transCount : 0;
  const drawTotalMs = Math.max(450, revealMs - totalTransMs);

  const eventSpeed = (ev: RouteEvent): number =>
    typeof ev.speed === "number" && Number.isFinite(ev.speed)
      ? Math.max(0.1, Math.min(5, ev.speed))
      : 1;

  const weights = scenes.map(s => {
    if (isTransitRole(s.role)) {
      // Scale flight scene duration gently with distance and inversely with user group speed.
      let sum = 0;
      for (const ev of s.events) {
        const sp = eventSpeed(ev);
        if (ev.kind === "arc") {
          sum += (1.15 + Math.min(1.45, Math.log10(Math.max(100, ev.distKm) / 80) * 0.65)) / sp;
        } else {
          sum += 0.55 / sp;
        }
      }
      return Math.max(0.18, sum);
    }
    const baseW = 0.45 + Math.pow(s.events.length, 0.72) * 0.42;
    const avgInvSpeed =
      s.events.reduce((acc, ev) => acc + 1 / eventSpeed(ev), 0) / Math.max(1, s.events.length);
    return Math.max(0.12, baseW * avgInvSpeed);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  const timedEvents: TimedEvent[] = [];
  let cursor = introMs;

  type SceneTimingMeta = {
    scene: Scene;
    legTimings: { ev: RouteEvent; startMs: number; endMs: number }[];
  };
  const sceneMeta: SceneTimingMeta[] = [];

  for (let si = 0; si < scenes.length; si++) {
    const scene = scenes[si];
    const transStartMs = cursor;
    const drawStartMs = needsTransBefore[si] ? cursor + perTransMs : cursor;
    const sceneDrawDur = (weights[si] / totalWeight) * drawTotalMs;
    const endMs = drawStartMs + sceneDrawDur;

    scene.transStartMs = transStartMs;
    scene.drawStartMs = drawStartMs;
    scene.endMs = endMs;
    cursor = endMs;

    const n = scene.events.length;
    const isTransitScene = isTransitRole(scene.role);
    const legTimings: { ev: RouteEvent; startMs: number; endMs: number }[] = [];
    const evWeights = scene.events.map(ev => 1 / eventSpeed(ev));
    const evWeightSum = evWeights.reduce((a, b) => a + b, 0) || 1;
    const hasMixedSpeeds = evWeights.some(w => Math.abs(w - evWeights[0]) > 0.001);

    if (isTransitScene) {
      // Flight arcs fill almost the entire transit scene so the camera glides smoothly departure -> destination
      let evCursor = drawStartMs;
      for (let ei = 0; ei < n; ei++) {
        const segDur = sceneDrawDur * (evWeights[ei] / evWeightSum);
        const drawDur = Math.max(70, segDur - Math.min(140, segDur * 0.05));
        const sMs = evCursor;
        const eMs = Math.min(endMs, sMs + drawDur);
        const te: TimedEvent = {
          ev: scene.events[ei],
          startMs: sMs,
          endMs: Math.max(sMs + 40, eMs),
          targetZoom: scene.cam.zoom,
        };
        timedEvents.push(te);
        legTimings.push({ ev: scene.events[ei], startMs: sMs, endMs: te.endMs });
        evCursor += segDur;
      }
    } else if (n <= 6 || hasMixedSpeeds) {
      let evCursor = drawStartMs;
      for (let ei = 0; ei < n; ei++) {
        const ev = scene.events[ei];
        const segDur = sceneDrawDur * (evWeights[ei] / evWeightSum);
        const pauseMs = Math.min(220, segDur * 0.14);
        const drawDur = Math.max(70, segDur - pauseMs);
        const sMs = evCursor;
        const isStayPulse = ev.kind === "overseas-stay" || ev.kind === "home-local";
        const evDur = isStayPulse ? Math.min(drawDur, 800) : drawDur;
        const eMs = Math.min(endMs, sMs + evDur);
        timedEvents.push({
          ev,
          startMs: sMs,
          endMs: Math.max(sMs + 40, eMs),
          targetZoom: scene.cam.zoom,
        });
        legTimings.push({ ev, startMs: sMs, endMs: Math.max(sMs + 40, eMs) });
        evCursor += segDur;
      }
    } else {
      const step = sceneDrawDur / n;
      const drawDur = Math.max(160, Math.min(sceneDrawDur * 0.45, Math.max(380, step - Math.min(200, step * 0.14))));
      const maxStartOffset = Math.max(0, sceneDrawDur - Math.min(drawDur, sceneDrawDur));
      for (let ei = 0; ei < n; ei++) {
        const ev = scene.events[ei];
        const frac = n > 1 ? ei / (n - 1) : 0;
        const sMs = drawStartMs + frac * maxStartOffset;
        const isStayPulse = ev.kind === "overseas-stay" || ev.kind === "home-local";
        const evDur = isStayPulse ? Math.min(320, drawDur) : drawDur;
        const eMs = Math.min(endMs, sMs + evDur);
        timedEvents.push({
          ev,
          startMs: sMs,
          endMs: Math.max(sMs + 90, eMs),
          targetZoom: scene.cam.zoom,
        });
        legTimings.push({ ev, startMs: sMs, endMs: Math.max(sMs + 90, eMs) });
      }
    }
    sceneMeta.push({ scene, legTimings });
  }

  // Legs can overlap. Switch photos on arrival, independently of which leg started last.
  const photoCues: PlaybackPlan["photoCues"] = [];
  for (const { ev, startMs, endMs } of timedEvents) {
    const previous = photoCues.at(-1);
    if (ev.activePhoto?.cueId === previous?.photo?.cueId) continue;
    const arrival = ev.kind === "arc" && ev.distKm > 0 ? endMs : startMs;
    photoCues.push({ atMs: Math.max(arrival, previous?.atMs ?? 0), photo: ev.activePhoto });
  }

  const cruiseZoomForDist = (distKm: number): number => {
    if (distKm >= 4500) return 2.7;
    if (distKm >= 2200) return 3.4;
    if (distKm >= 1000) return 4.4;
    if (distKm >= 450) return 5.4;
    return 6.3;
  };

  const wrapDeltaLon = (fromLon: number, toLon: number): number => {
    let d = toLon - fromLon;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    return d;
  };

  const sampleTransitCam = (si: number, t: number): CameraState => {
    const meta = sceneMeta[si];
    const scene = meta.scene;
    const legs = meta.legTimings;
    if (!legs.length) return scene.cam;

    // Only blend from/to neighboring NON-transit local scenes (never into another transit scene's static midpoint cam,
    // and never into overview before the return flight lands — finaleZoom handles landing -> overview!)
    const prevScene = si > 0 ? scenes[si - 1] : null;
    const nextScene = si < scenes.length - 1 ? scenes[si + 1] : null;
    const prevSceneCam = prevScene && !isTransitRole(prevScene.role) ? prevScene.cam : null;
    const nextSceneCam = nextScene && !isTransitRole(nextScene.role) ? nextScene.cam : null;

    // Pick active leg (or last completed leg during brief trailing settle)
    let legIdx = legs.length - 1;
    for (let li = 0; li < legs.length; li++) {
      if (t <= legs[li].endMs || li === legs.length - 1) {
        legIdx = li;
        break;
      }
    }
    const leg = legs[legIdx];
    const ev = leg.ev;
    const rawU = Math.max(0, Math.min(1, (t - leg.startMs) / Math.max(1, leg.endMs - leg.startMs)));
    // Track smoothly with the drawing arc head from departure -> destination (same easing as arc drawing!)
    const arcProgress = easeEventProgress(ev, rawU);
    const { head } = sliceCoordsProgress(ev.coords, arcProgress);

    let lat = head[0];
    let pacLon = head[1];

    // Smooth takeoff blend from previous local scene center into departure point (first 22% of first leg)
    if (legIdx === 0 && prevSceneCam && rawU < 0.22) {
      const b = easeInOutCubic(rawU / 0.22);
      lat = prevSceneCam.lat + (lat - prevSceneCam.lat) * b;
      pacLon = prevSceneCam.pacLon + wrapDeltaLon(prevSceneCam.pacLon, pacLon) * b;
    }
    // Smooth landing blend from arrival point into next local scene center (last 22% of last leg)
    if (legIdx === legs.length - 1 && nextSceneCam && rawU > 0.78) {
      const b = easeInOutCubic((rawU - 0.78) / 0.22);
      lat = lat + (nextSceneCam.lat - lat) * b;
      pacLon = pacLon + wrapDeltaLon(pacLon, nextSceneCam.pacLon) * b;
    }

    const cruiseZForEvent = (event: RouteEvent, fallbackSceneCam: CameraState) =>
      Math.min(fallbackSceneCam.zoom + 0.6, cruiseZoomForDist(event.distKm));
    const legCruiseZ = (idx: number) => cruiseZForEvent(legs[idx].ev, scene.cam);
    const cruiseZ = legCruiseZ(legIdx);

    // Match boundary zoom seamlessly when two transit scenes sit back-to-back
    const prevTransitBoundaryZ = () => {
      if (!prevScene || !isTransitRole(prevScene.role)) return Math.min(6.4, cruiseZ + 1.8);
      const prevLegs = sceneMeta[si - 1].legTimings;
      const prevLastZ = prevLegs.length ? cruiseZForEvent(prevLegs[prevLegs.length - 1].ev, prevScene.cam) : prevScene.cam.zoom;
      return Math.min(6.2, Math.max(prevLastZ, cruiseZ) + 1.2);
    };
    const nextTransitBoundaryZ = () => {
      if (!nextScene || !isTransitRole(nextScene.role)) return Math.min(6.4, cruiseZ + 1.8);
      const nextLegs = sceneMeta[si + 1].legTimings;
      const nextFirstZ = nextLegs.length ? cruiseZForEvent(nextLegs[0].ev, nextScene.cam) : nextScene.cam.zoom;
      return Math.min(6.2, Math.max(cruiseZ, nextFirstZ) + 1.2);
    };

    const startZ =
      legIdx === 0
        ? prevSceneCam
          ? prevSceneCam.zoom
          : prevTransitBoundaryZ()
        : Math.min(6.2, Math.max(legCruiseZ(legIdx - 1), cruiseZ) + 1.2);
    const endZ =
      legIdx === legs.length - 1
        ? nextSceneCam
          ? nextSceneCam.zoom
          : nextTransitBoundaryZ()
        : Math.min(6.2, Math.max(cruiseZ, legCruiseZ(legIdx + 1)) + 1.2);
    const linZ = startZ + (endZ - startZ) * easeInOutCubic(rawU);
    // Parabolic cruise altitude dip in the middle of the flight so Earth's curvature & path shine
    const bell = Math.sin(rawU * Math.PI);
    const zoom = linZ + Math.min(0, cruiseZ - linZ) * bell;

    // Keep the flying head centered in the unobstructed region clear of top HUD and bottom photo area
    const shiftWeight =
      (legIdx === 0 && prevSceneCam && rawU < 0.22 ? easeInOutCubic(rawU / 0.22) : 1) *
      (legIdx === legs.length - 1 && nextSceneCam && rawU > 0.78 ? 1 - easeInOutCubic((rawU - 0.78) / 0.22) : 1);
    const worldPx = 256 * Math.pow(2, zoom);
    const targetShiftX = safeFrame ? (safeFrame.left + safeFrame.right) / 2 - logicalW / 2 : 0;
    const targetShiftY = safeFrame ? (safeFrame.top + safeFrame.bottom) / 2 - logicalH / 2 : 0.032 * logicalH;
    const shiftRightPx = targetShiftX * shiftWeight;
    const shiftDownPx = targetShiftY * shiftWeight;
    const shiftedLat = mercYToLat(Math.max(0.02, Math.min(0.98, latToMercY(lat) - shiftDownPx / worldPx)));
    const shiftedLon = shiftRightPx ? mercXToLon(lonToMercX(pacLon) - shiftRightPx / worldPx) : pacLon;

    return { lat: shiftedLat, pacLon: shiftedLon, zoom };
  };

  // Exact piecewise 30Hz camera samples:
  // - local scenes: hold steady while routes draw
  // - transit scenes: fly smoothly along the globe from departure -> cruising altitude -> destination
  const sampleStepMs = 1000 / 30;
  const sampleCount = Math.max(2, Math.ceil(totalMs / sampleStepMs) + 1);
  const finaleStart = introMs + revealMs;
  // Finish zooming the 3D globe out to the overview cleanly in the first 58% of finaleZoomMs,
  // then hold steady at the exact overview pose while cross-fading into the 2D flat map.
  const finaleZoomEnd = finaleStart + Math.round(finaleZoomMs * 0.58);
  const lastScene = scenes.length ? scenes[scenes.length - 1] : null;
  const lastSceneCam = lastScene
    ? isTransitRole(lastScene.role)
      ? sampleTransitCam(scenes.length - 1, lastScene.endMs)
      : lastScene.cam
    : overview;

  const samples: CameraState[] = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const t = i * sampleStepMs;
    if (!scenes.length) {
      samples[i] = overview;
      continue;
    }
    if (t <= introMs) {
      samples[i] = isTransitRole(scenes[0].role) ? sampleTransitCam(0, scenes[0].drawStartMs) : scenes[0].cam;
      continue;
    }
    if (t >= finaleZoomEnd) {
      samples[i] = overview;
      continue;
    }
    if (t >= finaleStart) {
      const u = (t - finaleStart) / Math.max(1, finaleZoomEnd - finaleStart);
      samples[i] = interpolateCam(lastSceneCam, overview, u);
      continue;
    }
    let placed = false;
    for (let si = 0; si < scenes.length; si++) {
      const scene = scenes[si];
      if (t < scene.drawStartMs && si > 0 && needsTransBefore[si]) {
        const u = (t - scene.transStartMs) / Math.max(1, scene.drawStartMs - scene.transStartMs);
        samples[i] = interpolateCam(scenes[si - 1].cam, scene.cam, u);
        placed = true;
        break;
      }
      if (t <= scene.endMs) {
        samples[i] = isTransitRole(scene.role) ? sampleTransitCam(si, t) : scene.cam;
        placed = true;
        break;
      }
    }
    if (!placed) samples[i] = lastSceneCam;
  }

  return {
    totalMs,
    introMs,
    revealMs,
    finaleZoomMs,
    holdMs,
    timedEvents,
    photoCues,
    overview,
    staticOverview,
    samples,
    sampleStepMs,
  };
}

export function sampleCamera(plan: PlaybackPlan, elapsedMs: number): CameraState {
  if (!plan.samples.length) return plan.overview;
  if (elapsedMs <= 0) return plan.samples[0];
  const exact = elapsedMs / plan.sampleStepMs;
  const i0 = Math.floor(exact);
  if (i0 >= plan.samples.length - 1) return plan.samples[plan.samples.length - 1];
  const frac = exact - i0;
  const a = plan.samples[i0];
  const b = plan.samples[i0 + 1];
  const mx = lonToMercX(a.pacLon) + (lonToMercX(b.pacLon) - lonToMercX(a.pacLon)) * frac;
  const my = latToMercY(a.lat) + (latToMercY(b.lat) - latToMercY(a.lat)) * frac;
  return {
    lat: mercYToLat(my),
    pacLon: mercXToLon(mx),
    zoom: a.zoom + (b.zoom - a.zoom) * frac,
  };
}
