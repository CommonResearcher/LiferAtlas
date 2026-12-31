import { toPacificLon } from "./map-styles";
import { haversineKm, type RouteDetailMode } from "./regions-kr";
import type { RouteEvent, RoutePoint, RouteStory, SceneRole } from "./route-engine";

export type CameraState = {
  lat: number;
  pacLon: number;
  zoom: number;
};

export type TimedEvent = {
  ev: RouteEvent;
  startMs: number;
  endMs: number;
  targetZoom: number;
};

export type PlaybackPlan = {
  totalMs: number;
  introMs: number;
  revealMs: number;
  finaleZoomMs: number;
  holdMs: number;
  timedEvents: TimedEvent[];
  overview: CameraState;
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
  opts?: { padX?: number; padY?: number; minZoom?: number; maxZoom?: number; fallback?: CameraState },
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
  const spanX = Math.max(0.004, maxMx - minMx);
  const spanY = Math.max(0.004, maxMy - minMy);
  const availW = logicalW * (opts?.padX ?? 0.78);
  const availH = logicalH * (opts?.padY ?? 0.72);
  const zoomX = Math.log2(availW / (spanX * 256));
  const zoomY = Math.log2(availH / (spanY * 256));
  const minZ = opts?.minZoom ?? 0.9;
  const maxZ = opts?.maxZoom ?? 9.2;
  const zoom = Math.max(minZ, Math.min(maxZ, Math.min(zoomX, zoomY)));
  return {
    lat: mercYToLat(centerMy),
    pacLon: mercXToLon(centerMx),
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
    if (s.isSeoul) continue;
    allPts.push([s.lat, toPacificLon(s.lon)]);
  }
  for (const ev of events) {
    if (ev.kind !== "arc") continue;
    for (const pt of ev.coords) allPts.push(pt);
  }
  const overview = fitCameraToPoints(allPts, logicalW, logicalH, {
    padX: 0.88,
    padY: 0.58,
    minZoom: 0.85,
    maxZoom: 9.0,
    fallback: { lat: home?.lat ?? 36.3, pacLon: toPacificLon(home?.lon ?? 127.8), zoom: 6.4 },
  });

  // Korea overview camera
  const krPts: [number, number][] = [];
  if (home) krPts.push([home.lat, toPacificLon(home.lon)]);
  for (const s of story.stops) {
    if (s.isKorea && !s.isSeoul) krPts.push([s.lat, toPacificLon(s.lon)]);
  }
  const koreaOverview = fitCameraToPoints(krPts, logicalW, logicalH, {
    padX: 0.76,
    padY: 0.68,
    minZoom: 5.8,
    maxZoom: 7.4,
    fallback: { lat: 36.35, pacLon: 127.85, zoom: 6.5 },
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

  // Split long overseas blocks into regional sub-scenes (e.g. AK mainland vs Unalaska vs St. Paul)
  const isDenseLocalCluster = (evs: RouteEvent[]) => {
    if (evs.length < 4) return false;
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
    const splitAt = new Set<number>();
    for (let i = 1; i < rs.events.length; i++) {
      const ev = rs.events[i];
      if (ev.kind !== "arc") continue;
      if (ev.distKm > 450) {
        splitAt.add(i);
      } else if (detailMode === "detailed" && ev.distKm > 250) {
        let prevStart = i - 1;
        while (prevStart > 0 && !(rs.events[prevStart].kind === "arc" && rs.events[prevStart].distKm > 250)) {
          prevStart--;
        }
        let nextEnd = i + 1;
        while (nextEnd < rs.events.length && !(rs.events[nextEnd].kind === "arc" && rs.events[nextEnd].distKm > 250)) {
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

  // Absorb isolated single-stop layovers (e.g. Seattle / Salt Lake / JFK) into fast transit so camera doesn't stall
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    if (s.role !== "overseas-local" || s.events.length !== 1) continue;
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
      // Zoom strictly into the local overseas region (excludes home in Korea)
      const pts: [number, number][] = [];
      for (const ev of scene.events) {
        if (ev.stop) pts.push([ev.stop.lat, toPacificLon(ev.stop.lon)]);
        for (const pt of ev.coords) pts.push(pt);
      }
      scene.cam = fitCameraToPoints(pts, logicalW, logicalH, {
        padX: 0.76,
        padY: 0.66,
        minZoom: 2.2,
        maxZoom: detailMode === "detailed" ? 10.2 : 8.6,
        fallback: overview,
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
        padX: 0.80,
        padY: 0.66,
        minZoom: 0.95,
        maxZoom: 6.2,
        fallback: overview,
      });
    }
  }

  // Snappy explicit camera transition between consecutive scenes (capped at 28% of revealMs)
  const transCount = Math.max(0, scenes.length - 1);
  const rawPerTrans = transCount > 0 ? Math.min(360, Math.max(160, Math.round((revealMs * 0.22) / transCount))) : 0;
  const totalTransMs = transCount > 0 ? Math.min(revealMs * 0.28, rawPerTrans * transCount) : 0;
  const perTransMs = transCount > 0 ? totalTransMs / transCount : 0;
  const drawTotalMs = Math.max(450, revealMs - totalTransMs);

  const weights = scenes.map(s => {
    if (s.role === "transit-out" || s.role === "transit-back") return 0.42;
    return 0.45 + Math.pow(s.events.length, 0.72) * 0.42;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  const timedEvents: TimedEvent[] = [];
  let cursor = introMs;

  for (let si = 0; si < scenes.length; si++) {
    const scene = scenes[si];
    const transStartMs = cursor;
    const drawStartMs = si === 0 ? cursor : cursor + perTransMs;
    const sceneDrawDur = (weights[si] / totalWeight) * drawTotalMs;
    const endMs = drawStartMs + sceneDrawDur;

    scene.transStartMs = transStartMs;
    scene.drawStartMs = drawStartMs;
    scene.endMs = endMs;
    cursor = endMs;

    const n = scene.events.length;
    const isTransitScene = scene.role === "transit-out" || scene.role === "transit-back";
    if (n <= 6) {
      const segDur = sceneDrawDur / Math.max(1, n);
      const maxArcDur = isTransitScene ? 420 : 340;
      const drawDur = Math.max(110, Math.min(segDur * 0.90, maxArcDur));
      for (let ei = 0; ei < n; ei++) {
        const sMs = drawStartMs + ei * segDur;
        timedEvents.push({
          ev: scene.events[ei],
          startMs: sMs,
          endMs: Math.min(endMs, sMs + drawDur),
          targetZoom: scene.cam.zoom,
        });
      }
    } else {
      const drawDur = Math.max(160, Math.min(380, sceneDrawDur * 0.22));
      const maxStartOffset = Math.max(0, sceneDrawDur - Math.min(drawDur, sceneDrawDur));
      for (let ei = 0; ei < n; ei++) {
        const ev = scene.events[ei];
        const frac = n > 1 ? ei / (n - 1) : 0;
        const sMs = drawStartMs + frac * maxStartOffset;
        const isStayPulse = ev.kind === "overseas-stay" || ev.kind === "seoul";
        const evDur = isStayPulse ? Math.min(160, drawDur) : drawDur;
        const eMs = Math.min(endMs, sMs + evDur);
        timedEvents.push({
          ev,
          startMs: sMs,
          endMs: Math.max(sMs + 90, eMs),
          targetZoom: scene.cam.zoom,
        });
      }
    }
  }

  // Exact piecewise 30Hz camera samples: move -> hold still while drawing -> move
  const sampleStepMs = 1000 / 30;
  const sampleCount = Math.max(2, Math.ceil(totalMs / sampleStepMs) + 1);
  const finaleStart = introMs + revealMs;
  const finaleEnd = finaleStart + finaleZoomMs;
  const lastSceneCam = scenes.length ? scenes[scenes.length - 1].cam : overview;

  const samples: CameraState[] = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const t = i * sampleStepMs;
    if (!scenes.length) {
      samples[i] = overview;
      continue;
    }
    if (t <= introMs) {
      samples[i] = scenes[0].cam;
      continue;
    }
    if (t >= finaleEnd) {
      samples[i] = overview;
      continue;
    }
    if (t >= finaleStart) {
      const u = (t - finaleStart) / Math.max(1, finaleZoomMs);
      samples[i] = interpolateCam(lastSceneCam, overview, u);
      continue;
    }
    let placed = false;
    for (let si = 0; si < scenes.length; si++) {
      const scene = scenes[si];
      if (t < scene.drawStartMs && si > 0) {
        const u = (t - scene.transStartMs) / Math.max(1, scene.drawStartMs - scene.transStartMs);
        samples[i] = interpolateCam(scenes[si - 1].cam, scene.cam, u);
        placed = true;
        break;
      }
      if (t <= scene.endMs) {
        samples[i] = scene.cam;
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
    overview,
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
