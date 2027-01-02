import { coordsForRegion } from "bird-taxonomy/regions";
import type { Lang } from "./i18n";
import type { ChecklistVisit } from "./life-list";
import { toPacificLon } from "./map-styles";
import { haversineKm, resolveRegionForChecklist, type RouteDetailMode } from "./regions-kr";
export type { RouteDetailMode };

export type RoutePoint = {
  label: string;
  lat: number;
  lon: number;
  regionKey?: string;
};

export type CustomStopKind = "stay" | "waypoint" | "home" | "airport";

// Keep the insertion tied to the visit even when a different period is selected.
export const beforeVisitKey = (stopId: string) => `before:${stopId}`;

export type CustomStop = {
  id: string;
  afterStopId: string;
  kind: CustomStopKind;
  label: string;
  lat: number;
  lon: number;
};

// Keep a flat list so removing a custom point never removes the points added after it.
export function insertCustomPoint(points: CustomStop[], point: CustomStop): CustomStop[] {
  const index = points.findIndex(p => p.id === point.afterStopId);
  if (index < 0) return [...points, point];
  const key = points[index].afterStopId;
  const next = points.slice();
  next.splice(key.startsWith("before:") ? index : index + 1, 0, { ...point, afterStopId: key });
  return next;
}

export type RoutePhotoCue = {
  id: string;
  afterStopId: string;
  mode: "show" | "hide";
  photoId?: string;
  caption?: string;
};

export type ActiveRoutePhoto = {
  cueId: string;
  photoId: string;
  caption?: string;
};

export type TransitionOverride = "stay" | "home";

export type RouteEdits = {
  home: RoutePoint | null;
  startFromHome: boolean | null; // null = auto (true if first stop is KR, false if overseas like Antarctica)
  endAtHome: boolean;
  transitionOverrides: Record<string, TransitionOverride>;
  customStops: CustomStop[];
  photoCues?: RoutePhotoCue[];
  hiddenSubIds: string[];
};

const ROUTE_EDITS_KEY_V2 = "lifer-atlas-route-edits-v2";
const ROUTE_EDITS_KEY_V1 = "lifer-atlas-route-edits-v1";

export function defaultRouteEdits(): RouteEdits {
  return {
    home: null,
    startFromHome: null,
    endAtHome: true,
    transitionOverrides: {},
    customStops: [],
    photoCues: [],
    hiddenSubIds: [],
  };
}

export function loadRouteEdits(): RouteEdits {
  const base = defaultRouteEdits();
  if (typeof window === "undefined") return base;
  try {
    const raw = localStorage.getItem(ROUTE_EDITS_KEY_V2);
    if (raw) {
      const p = JSON.parse(raw) as Partial<RouteEdits>;
      if (p && typeof p === "object") {
        return {
          home:
            p.home && typeof p.home.lat === "number" && typeof p.home.lon === "number"
              ? {
                  label: typeof p.home.label === "string" && p.home.label.trim() ? p.home.label : "시작점",
                  lat: p.home.lat,
                  lon: p.home.lon,
                  ...(typeof p.home.regionKey === "string" && p.home.regionKey.trim()
                    ? { regionKey: p.home.regionKey.trim() }
                    : {}),
                }
              : null,
          startFromHome: typeof p.startFromHome === "boolean" ? p.startFromHome : null,
          endAtHome: typeof p.endAtHome === "boolean" ? p.endAtHome : true,
          transitionOverrides:
            p.transitionOverrides && typeof p.transitionOverrides === "object" ? p.transitionOverrides : {},
          customStops: Array.isArray(p.customStops)
            ? p.customStops.filter(
                (s): s is CustomStop =>
                  Boolean(s) &&
                  typeof s.id === "string" &&
                  typeof s.afterStopId === "string" &&
                  typeof s.lat === "number" &&
                  typeof s.lon === "number",
              )
            : [],
          photoCues: Array.isArray(p.photoCues)
            ? p.photoCues.filter(
                (c): c is RoutePhotoCue =>
                  Boolean(c) &&
                  typeof c.id === "string" &&
                  typeof c.afterStopId === "string" &&
                  (c.mode === "show" || c.mode === "hide"),
              )
            : [],
          hiddenSubIds: Array.isArray(p.hiddenSubIds)
            ? [...new Set(p.hiddenSubIds.filter((id): id is string => typeof id === "string" && id.length > 0))]
            : [],
        };
      }
    }
    // Migrate home location from v1 if present
    const rawV1 = localStorage.getItem(ROUTE_EDITS_KEY_V1);
    if (rawV1) {
      const v1 = JSON.parse(rawV1) as { home?: { label?: string; lat?: number; lon?: number } | null };
      if (v1?.home && typeof v1.home.lat === "number" && typeof v1.home.lon === "number") {
        base.home = {
          label: typeof v1.home.label === "string" && v1.home.label.trim() ? v1.home.label : "시작점",
          lat: v1.home.lat,
          lon: v1.home.lon,
        };
      }
    }
  } catch {}
  return base;
}

export function saveRouteEdits(edits: RouteEdits): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ROUTE_EDITS_KEY_V2, JSON.stringify(edits));
  } catch {}
}

export function tripColor(tripIndex: number): string {
  // Golden-angle high-luminance cinematic palette that pops sharply over dark satellite tiles
  const hue = (tripIndex * 137.508 + 190) % 360;
  return `hsl(${hue.toFixed(1)}, 92%, 65%)`;
}

export type VisitStop = {
  id: string;
  regionKey: string;
  cc: string;
  countryLabel: string;
  label: string;
  lat: number;
  lon: number;
  isKorea: boolean;
  isHomeRegion: boolean;
  isJeju: boolean;
  isOverseas: boolean;
  startDate: string;
  endDate: string;
  stayDays: number;
  checklistCount: number;
  speciesKeys: string[];
  speciesCount: number;
  subIds: string[];
};

export type StoryNodeKind = "home-start" | "home-return" | "home-end" | "visit" | "custom" | "photo" | "hidden";

export type StoryNode = {
  id: string;
  kind: StoryNodeKind;
  label: string;
  lat: number;
  lon: number;
  color?: string;
  tripIndex?: number;
  stop?: VisitStop;
  customStop?: CustomStop;
  photoCue?: RoutePhotoCue;
  transitionKey?: string;
  isDefaultReturn?: boolean;
  afterStopId?: string;
};

export type RouteEventKind = "arc" | "home-local" | "overseas-stay";
export type SceneRole = "korea" | "transit-out" | "overseas-local" | "transit-back";

export type RouteEvent = {
  id: string;
  kind: RouteEventKind;
  sceneRole?: SceneRole;
  date: string;
  activePhoto?: ActiveRoutePhoto | null;
  endDate?: string;
  tripIndex: number;
  color: string;
  label: string;
  subtitle?: string;
  from: { lat: number; lon: number; label: string };
  to: { lat: number; lon: number; label: string };
  coords: [number, number][];
  isAir: boolean;
  distKm: number;
  stop?: VisitStop;
  storyNodeId?: string;
  pairKey?: string;
  // For real-time cumulative HUD stats
  statsCc?: string;
  statsCountryLabel?: string;
  statsRegionKey?: string;
  statsRegionLabel?: string;
  statsIsKorea?: boolean;
  statsIsOverseas?: boolean;
  statsCountVisit?: boolean;
  statsChecklistCount?: number;
  statsSpeciesKeys?: string[];
  // Cumulative counters within the current overseas trip (reset after returning home)
  overseasTripSpecies?: number;
  overseasTripChecklists?: number;
};

export type HudStats = {
  totalSpecies: number;
  totalChecklists: number;
  totalDistanceKm: number;
  koreaSpecies: number;
  koreaRegions: { regionKey: string; label: string; visits: number }[];
  overseasCountries: { cc: string; label: string; visits: number; species: number }[];
  countryStats: Record<string, { label: string; species: number; checklists: number }>;
};

export type RouteStory = {
  stops: VisitStop[];
  nodes: StoryNode[];
  events: RouteEvent[];
  skippedNoCoords: number;
  stats: HudStats;
  monthOptions: [month: string, count: number][];
  firstIsOverseas: boolean;
};

function dayDiff(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 999;
  return Math.round((tb - ta) / 86400000);
}

export function normalizePairKey(a: { lat: number; lon: number }, b: { lat: number; lon: number }): string {
  const ka = `${a.lat.toFixed(2)},${a.lon.toFixed(2)}`;
  const kb = `${b.lat.toFixed(2)},${b.lon.toFixed(2)}`;
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

/**
 * Directional curved path that always bends to the LEFT of the travel direction.
 * That guarantees outbound (A -> B) and return (B -> A) bend on OPPOSITE sides,
 * forming a clean symmetric loop. Repeated trips fan out gracefully.
 */
export function buildDirectionalCurve(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  opts?: { repeatIndex?: number; segments?: number },
): [number, number][] {
  const repeatIndex = opts?.repeatIndex ?? 0;
  const distKm = haversineKm(from.lat, from.lon, to.lat, to.lon);
  const segments = opts?.segments ?? (distKm > 1200 ? 48 : 28);

  if (distKm > 1200) {
    // Great-circle slerp with gentle perpendicular curve offset
    const toRad = Math.PI / 180;
    const toDeg = 180 / Math.PI;
    const lat1 = from.lat * toRad;
    const lon1 = from.lon * toRad;
    const lat2 = to.lat * toRad;
    const lon2 = to.lon * toRad;

    const x1 = Math.cos(lat1) * Math.cos(lon1);
    const y1 = Math.cos(lat1) * Math.sin(lon1);
    const z1 = Math.sin(lat1);
    const x2 = Math.cos(lat2) * Math.cos(lon2);
    const y2 = Math.cos(lat2) * Math.sin(lon2);
    const z2 = Math.sin(lat2);

    const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
    const omega = Math.acos(dot);

    const base: [number, number][] = [];
    let prevLon: number | null = null;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      let latDeg: number;
      let lonDeg: number;
      if (omega < 1e-6) {
        latDeg = from.lat + (to.lat - from.lat) * t;
        lonDeg = from.lon + (to.lon - from.lon) * t;
      } else {
        const sinO = Math.sin(omega);
        const a = Math.sin((1 - t) * omega) / sinO;
        const b = Math.sin(t * omega) / sinO;
        const x = a * x1 + b * x2;
        const y = a * y1 + b * y2;
        const z = a * z1 + b * z2;
        latDeg = Math.atan2(z, Math.sqrt(x * x + y * y)) * toDeg;
        lonDeg = Math.atan2(y, x) * toDeg;
      }
      let pacLon = toPacificLon(lonDeg);
      if (prevLon !== null) {
        while (pacLon - prevLon > 180) pacLon -= 360;
        while (pacLon - prevLon < -180) pacLon += 360;
      }
      prevLon = pacLon;
      base.push([latDeg, pacLon]);
    }

    // Apply subtle left-side normal bulge so outbound and return separate clearly
    const p0 = base[0];
    const pN = base[base.length - 1];
    const dLat = pN[0] - p0[0];
    const dLon = pN[1] - p0[1];
    const len = Math.hypot(dLat, dLon);
    if (len < 0.01) return base;
    const nx = dLat / len;   // left normal in (lat, lon) where +lon is right, +lat is up -> (-dLat, dLon) or (dLon, -dLat)
    const ny = -dLon / len;
    // Wait: screen vector is (dx=dLon, dy=-dLat). Left normal in screen is (-dy, dx) = (dLat, dLon)
    // In (lat, lon): deltaLon = -dLat, deltaLat = dLon... let's verify:
    // Moving East (dLon=+1, dLat=0): screen (+1, 0). Left is North (dLon=0, dLat=+1).
    // Moving West (dLon=-1, dLat=0): screen (-1, 0). Left is South (dLon=0, dLat=-1).
    // So leftNormal(lat, lon) = (dLon/len, -dLat/len)!
    void nx;
    void ny;
    const lLat = dLon / len;
    const lLon = -dLat / len;
    const mag = Math.min(12, len * 0.11 + Math.min(repeatIndex, 5) * 1.4);

    return base.map(([lat, lon], i) => {
      const t = i / segments;
      const bell = Math.sin(t * Math.PI);
      const nextLat = Math.max(-84, Math.min(84, lat + lLat * mag * bell));
      return [nextLat, lon + lLon * mag * bell];
    });
  }

  // Quadratic Bezier in Pacific-centered coordinates
  const lon1 = toPacificLon(from.lon);
  let lon2 = toPacificLon(to.lon);
  if (lon2 - lon1 > 180) lon2 -= 360;
  if (lon2 - lon1 < -180) lon2 += 360;
  const lat1 = from.lat;
  const lat2 = to.lat;
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  const len = Math.hypot(dLat, dLon);
  if (len < 1e-4) {
    return [
      [lat1, lon1],
      [lat2, lon2],
    ];
  }

  // Left normal in (lat, lon) space: East -> North, West -> South
  const lLat = dLon / len;
  const lLon = -dLat / len;
  const offset = Math.min(4.5, len * 0.24 + Math.min(repeatIndex, 6) * Math.max(0.06, len * 0.055));
  const ctrlLat = (lat1 + lat2) / 2 + lLat * offset;
  const ctrlLon = (lon1 + lon2) / 2 + lLon * offset;

  const pts: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const inv = 1 - t;
    pts.push([
      inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2,
      inv * inv * lon1 + 2 * inv * t * ctrlLon + t * t * lon2,
    ]);
  }
  return pts;
}

export function computeCumulativeHudStats(
  events: RouteEvent[],
  upToIdx: number,
  _lang: Lang,
): HudStats {
  const allSpecies = new Set<string>();
  const krSpecies = new Set<string>();
  const krRegions = new Map<string, { regionKey: string; label: string; visits: number }>();
  const osCountries = new Map<string, { cc: string; label: string; visits: number; species: Set<string> }>();
  const countryBuckets = new Map<string, { label: string; species: Set<string>; checklists: number }>();
  let totalChecklists = 0;
  let totalDistanceKm = 0;

  const limit = Math.min(events.length - 1, upToIdx);
  for (let i = 0; i <= limit; i++) {
    const ev = events[i];
    if (ev.kind === "arc") totalDistanceKm += ev.distKm;
    if (ev.statsChecklistCount) totalChecklists += ev.statsChecklistCount;
    if (!ev.statsCountVisit && !ev.statsSpeciesKeys?.length) continue;

    if (ev.statsSpeciesKeys) {
      for (const sp of ev.statsSpeciesKeys) {
        allSpecies.add(sp);
        if (ev.statsIsKorea) krSpecies.add(sp);
      }
    }

    const cc = ev.statsCc || (ev.statsIsKorea ? "KR" : "");
    if (cc) {
      let cBucket = countryBuckets.get(cc);
      if (!cBucket) {
        cBucket = {
          label: ev.statsCountryLabel || cc,
          species: new Set(),
          checklists: 0,
        };
        countryBuckets.set(cc, cBucket);
      }
      if (ev.statsChecklistCount) cBucket.checklists += ev.statsChecklistCount;
      if (ev.statsSpeciesKeys) {
        for (const sp of ev.statsSpeciesKeys) cBucket.species.add(sp);
      }
    }

    if (ev.statsIsKorea && ev.statsCountVisit && ev.statsRegionKey && ev.statsRegionLabel) {
      const prev = krRegions.get(ev.statsRegionKey);
      if (prev) prev.visits += 1;
      else krRegions.set(ev.statsRegionKey, { regionKey: ev.statsRegionKey, label: ev.statsRegionLabel, visits: 1 });
    }

    if (ev.statsIsOverseas && ev.statsCc && ev.statsCountryLabel) {
      let bucket = osCountries.get(ev.statsCc);
      if (!bucket) {
        bucket = { cc: ev.statsCc, label: ev.statsCountryLabel, visits: 0, species: new Set() };
        osCountries.set(ev.statsCc, bucket);
      }
      if (ev.statsCountVisit) bucket.visits += 1;
      if (ev.statsSpeciesKeys) {
        for (const sp of ev.statsSpeciesKeys) bucket.species.add(sp);
      }
    }
  }

  const countryStats: Record<string, { label: string; species: number; checklists: number }> = {};
  for (const [cc, bucket] of countryBuckets) {
    countryStats[cc] = {
      label: bucket.label,
      species: bucket.species.size,
      checklists: bucket.checklists,
    };
  }

  return {
    totalSpecies: allSpecies.size,
    totalChecklists,
    totalDistanceKm,
    koreaSpecies: krSpecies.size,
    koreaRegions: [...krRegions.values()].sort((a, b) => b.visits - a.visits || a.label.localeCompare(b.label, "ko")),
    overseasCountries: [...osCountries.values()]
      .map(c => ({ cc: c.cc, label: c.label, visits: c.visits, species: c.species.size }))
      .sort((a, b) => b.visits - a.visits || b.species - a.species || a.label.localeCompare(b.label, "ko")),
    countryStats,
  };
}

export function buildRouteStory(
  checklists: ChecklistVisit[],
  edits: RouteEdits,
  lang: Lang,
  detailMode: RouteDetailMode = "detailed",
): RouteStory {
  type Localized = { visit: ChecklistVisit; lat: number; lon: number; region: ReturnType<typeof resolveRegionForChecklist> };
  const localized: Localized[] = [];
  let skippedNoCoords = 0;

  for (const c of checklists) {
    let lat = c.lat;
    let lon = c.lon;
    if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      const reg = coordsForRegion(c.sp);
      if (reg) {
        lat = reg[0];
        lon = reg[1];
      }
    }
    if (typeof lat !== "number" || typeof lon !== "number") {
      skippedNoCoords++;
      continue;
    }
    const region = resolveRegionForChecklist({ sp: c.sp, cc: c.cc, county: c.county, loc: c.loc, lat, lon }, lang, detailMode);
    localized.push({ visit: c, lat, lon, region });
  }

  const home = edits.home;
  let homeRegionKey: string | null = null;
  let homeIsKorea = false;
  if (home) {
    if (home.regionKey) {
      homeRegionKey = home.regionKey;
      homeIsKorea = home.regionKey.startsWith("KR");
    } else {
      // Match nearest checklist within 3.5 km first so eBird's official S/P & County identify e.g. Songpa -> KR-11 accurately
      let bestKey: string | null = null;
      let bestDist = 3.5;
      let bestKr = false;
      for (const item of localized) {
        const d = haversineKm(home.lat, home.lon, item.lat, item.lon);
        if (d < bestDist) {
          bestDist = d;
          bestKey = item.region.regionKey;
          bestKr = item.region.isKorea;
        }
      }
      if (bestKey) {
        homeRegionKey = bestKey;
        homeIsKorea = bestKr;
      } else {
        const resolved = resolveRegionForChecklist({ loc: home.label, lat: home.lat, lon: home.lon }, lang, "summary");
        homeRegionKey = resolved.regionKey;
        homeIsKorea = resolved.isKorea;
      }
    }
  }
  const isHomeArea = (region: ReturnType<typeof resolveRegionForChecklist>, lat: number, lon: number): boolean => {
    if (!home || !homeRegionKey) return false;
    if (homeIsKorea) return region.regionKey === homeRegionKey;
    return haversineKm(home.lat, home.lon, lat, lon) <= 15;
  };

  const monthCounts = new Map<string, number>();
  for (const item of localized) {
    const m = item.visit.date.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) monthCounts.set(m, (monthCounts.get(m) ?? 0) + 1);
  }
  const monthOptions = [...monthCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  const hiddenSet = new Set(edits.hiddenSubIds ?? []);
  const activeLocalized: Localized[] = [];
  const hiddenLocalized: Localized[] = [];
  for (const item of localized) {
    if (hiddenSet.has(item.visit.subId)) hiddenLocalized.push(item);
    else activeLocalized.push(item);
  }

  // Group hidden checklists by consecutive (date, regionKey) so they stay visible for restore
  const hiddenNodes: StoryNode[] = [];
  let hSpecies = new Set<string>();
  let hDates = new Set<string>();
  const flushHidden = () => {
    const cur = hiddenNodes[hiddenNodes.length - 1]?.stop;
    if (!cur) return;
    cur.speciesKeys = [...hSpecies];
    cur.speciesCount = hSpecies.size;
    cur.stayDays = Math.max(1, hDates.size);
  };
  for (const item of hiddenLocalized) {
    const { visit, region } = item;
    const prevNode = hiddenNodes[hiddenNodes.length - 1];
    const prev = prevNode?.stop;
    if (prev && prev.regionKey === region.regionKey && prev.endDate === visit.date) {
      prev.endDate = visit.date;
      prev.checklistCount += 1;
      prev.subIds.push(visit.subId);
      hDates.add(visit.date);
      for (const k of visit.speciesKeys ?? []) hSpecies.add(k);
    } else {
      if (prev) flushHidden();
      hSpecies = new Set(visit.speciesKeys ?? []);
      hDates = new Set([visit.date]);
      const hs: VisitStop = {
        id: `hidden:${visit.subId}`,
        regionKey: region.regionKey,
        cc: region.cc,
        countryLabel: region.countryLabel,
        label: region.label,
        lat: region.lat,
        lon: region.lon,
        isKorea: region.isKorea,
        isHomeRegion: isHomeArea(region, item.lat, item.lon),
        isJeju: region.isJeju,
        isOverseas: region.isOverseas,
        startDate: visit.date,
        endDate: visit.date,
        stayDays: 1,
        checklistCount: 1,
        speciesKeys: [],
        speciesCount: visit.speciesCount,
        subIds: [visit.subId],
      };
      hiddenNodes.push({
        id: `node:hidden:${visit.subId}`,
        kind: "hidden",
        label: hs.label,
        lat: hs.lat,
        lon: hs.lon,
        stop: hs,
      });
    }
  }
  flushHidden();

  if (!activeLocalized.length) {
    return {
      stops: [],
      nodes: hiddenNodes,
      events: [],
      skippedNoCoords,
      stats: { totalSpecies: 0, totalChecklists: 0, totalDistanceKm: 0, koreaSpecies: 0, koreaRegions: [], overseasCountries: [], countryStats: {} },
      monthOptions,
      firstIsOverseas: false,
    };
  }

  // Merge consecutive active checklists into VisitStops
  // - Korea (incl. Seoul): same day + same regionKey (or detailed 2.5km/1.0km)
  // - Overseas: 1.5km (detailed) / 25km (summary) within 1 day
  const stops: VisitStop[] = [];
  let activeSpecies = new Set<string>();
  let activeDates = new Set<string>();
  let activeLatSum = 0;
  let activeLonSum = 0;

  const flushStop = () => {
    const cur = stops[stops.length - 1];
    if (!cur) return;
    cur.speciesKeys = [...activeSpecies];
    cur.speciesCount = activeSpecies.size;
    cur.stayDays = cur.isOverseas
      ? Math.max(activeDates.size, dayDiff(cur.startDate, cur.endDate) + 1)
      : Math.max(1, activeDates.size);
    if ((cur.isOverseas || (detailMode === "detailed" && !cur.isHomeRegion)) && cur.checklistCount > 1) {
      cur.lat = activeLatSum / cur.checklistCount;
      cur.lon = activeLonSum / cur.checklistCount;
    }
  };

  for (const item of activeLocalized) {
    const { visit, region } = item;
    const itemIsHome = isHomeArea(region, item.lat, item.lon);
    const prev = stops[stops.length - 1];
    const visitKeys = visit.speciesKeys ?? [];

    let canMerge = false;
    if (prev && prev.endDate === visit.date) {
      const dist = haversineKm(prev.lat, prev.lon, region.lat, region.lon);
      if (itemIsHome && prev.isHomeRegion) {
        // Group same-day visits inside the user's home region cleanly into one stats-only entry
        canMerge = true;
      } else if (region.isKorea && prev.isKorea) {
        if (detailMode === "detailed" && !itemIsHome && !prev.isHomeRegion) {
          canMerge = dist <= 2.5;
        } else {
          canMerge = prev.regionKey === region.regionKey;
        }
      } else if (region.isOverseas && prev.isOverseas) {
        const mergeKm = detailMode === "detailed" ? 1.5 : 25;
        canMerge = dist <= mergeKm;
      }
    }

    if (canMerge && prev) {
      prev.endDate = visit.date;
      prev.checklistCount += 1;
      prev.subIds.push(visit.subId);
      activeDates.add(visit.date);
      activeLatSum += region.lat;
      activeLonSum += region.lon;
      for (const k of visitKeys) activeSpecies.add(k);
    } else {
      if (prev) flushStop();
      activeSpecies = new Set(visitKeys);
      activeDates = new Set([visit.date]);
      activeLatSum = region.lat;
      activeLonSum = region.lon;
      stops.push({
        id: `stop:${visit.subId}`,
        regionKey: region.regionKey,
        cc: region.cc,
        countryLabel: region.countryLabel,
        label: region.label,
        lat: region.lat,
        lon: region.lon,
        isKorea: region.isKorea,
        isHomeRegion: itemIsHome,
        isJeju: region.isJeju,
        isOverseas: region.isOverseas,
        startDate: visit.date,
        endDate: visit.date,
        stayDays: 1,
        checklistCount: 1,
        speciesKeys: [],
        speciesCount: visit.speciesCount,
        subIds: [visit.subId],
      });
    }
  }
  flushStop();

  const firstIsOverseas = stops[0].isOverseas;
  const customByAfter = new Map<string, CustomStop[]>();
  for (const cs of edits.customStops) {
    const arr = customByAfter.get(cs.afterStopId) ?? [];
    if (cs.afterStopId.startsWith("before:")) arr.unshift(cs);
    else arr.push(cs);
    customByAfter.set(cs.afterStopId, arr);
  }
  const photoCueByAfter = new Map<string, RoutePhotoCue>();
  for (const pc of edits.photoCues ?? []) {
    photoCueByAfter.set(pc.afterStopId, pc);
  }

  // Build StoryNodes & RouteEvents
  const nodes: StoryNode[] = [];
  const events: RouteEvent[] = [];
  const pairRepeatCount = new Map<string, number>();

  let tripIndex = 0;
  let curColor = tripColor(tripIndex);

  const nextTrip = () => {
    tripIndex += 1;
    curColor = tripColor(tripIndex);
  };

  const pushArc = (
    from: { lat: number; lon: number; label: string },
    to: { lat: number; lon: number; label: string },
    meta: {
      id: string;
      date: string;
      endDate?: string;
      label: string;
      subtitle?: string;
      isAir: boolean;
      sceneRole: SceneRole;
      stop?: VisitStop;
      storyNodeId?: string;
      countVisit?: boolean;
      overseasTripSpecies?: number;
      overseasTripChecklists?: number;
    },
  ) => {
    const distKm = haversineKm(from.lat, from.lon, to.lat, to.lon);
    if (distKm < 0.2) {
      if (meta.countVisit && meta.stop) {
        events.push({
          id: meta.id,
          kind: "overseas-stay",
          sceneRole: meta.sceneRole,
          date: meta.date,
          endDate: meta.endDate,
          tripIndex,
          color: curColor,
          label: meta.label,
          subtitle: meta.subtitle,
          from,
          to,
          coords: [[to.lat, toPacificLon(to.lon)]],
          isAir: false,
          distKm: 0,
          stop: meta.stop,
          storyNodeId: meta.storyNodeId,
          statsCc: meta.stop.cc,
          statsCountryLabel: meta.stop.countryLabel,
          statsRegionKey: meta.stop.regionKey,
          statsRegionLabel: meta.stop.label,
          statsIsKorea: meta.stop.isKorea,
          statsIsOverseas: meta.stop.isOverseas,
          statsCountVisit: from.label !== to.label,
          statsChecklistCount: meta.stop.checklistCount,
          statsSpeciesKeys: meta.stop.speciesKeys,
          overseasTripSpecies: meta.overseasTripSpecies,
          overseasTripChecklists: meta.overseasTripChecklists,
        });
      }
      return;
    }
    const pk = normalizePairKey(from, to);
    const rep = pairRepeatCount.get(pk) ?? 0;
    pairRepeatCount.set(pk, rep + 1);
    const coords = buildDirectionalCurve(from, to, { repeatIndex: rep });

    events.push({
      id: meta.id,
      kind: "arc",
      sceneRole: meta.sceneRole,
      date: meta.date,
      endDate: meta.endDate,
      tripIndex,
      color: curColor,
      label: meta.label,
      subtitle: meta.subtitle,
      from,
      to,
      coords,
      isAir: meta.isAir,
      distKm,
      stop: meta.stop,
      storyNodeId: meta.storyNodeId,
      pairKey: pk,
      statsCc: meta.stop?.cc,
      statsCountryLabel: meta.stop?.countryLabel,
      statsRegionKey: meta.stop?.regionKey,
      statsRegionLabel: meta.stop?.label,
      statsIsKorea: meta.stop?.isKorea,
      statsIsOverseas: meta.stop?.isOverseas,
      statsCountVisit: meta.countVisit,
      statsChecklistCount: meta.countVisit ? meta.stop?.checklistCount : undefined,
      statsSpeciesKeys: meta.countVisit ? meta.stop?.speciesKeys : undefined,
      overseasTripSpecies: meta.overseasTripSpecies,
      overseasTripChecklists: meta.overseasTripChecklists,
    });
  };

  let activePhoto: ActiveRoutePhoto | null = null;
  let anchor: { lat: number; lon: number; label: string } | null = null;
  let anchorIsOverseas = false;
  let osTripSpecies = new Set<string>();
  let osTripChecklists = 0;

  const resetOsTrip = () => {
    osTripSpecies = new Set();
    osTripChecklists = 0;
  };
  const addStopToOsTrip = (s: VisitStop) => {
    osTripChecklists += s.checklistCount;
    for (const k of s.speciesKeys) osTripSpecies.add(k);
  };

  if (home) {
    nodes.push({
      id: "home:start",
      kind: "home-start",
      label: home.label,
      lat: home.lat,
      lon: home.lon,
      color: curColor,
      tripIndex,
    });
    anchor = { lat: home.lat, lon: home.lon, label: home.label };
    anchorIsOverseas = false;
  }

  const applyPhoto = (point: { id: string; lat: number; lon: number }) => {
    const photoCue = photoCueByAfter.get(point.id);
    if (!photoCue) return;
    activePhoto = photoCue.mode === "show" && photoCue.photoId
      ? { cueId: photoCue.id, photoId: photoCue.photoId, caption: photoCue.caption } : null;
    nodes.push({
      id: `photo:${photoCue.id}`, kind: "photo", lat: point.lat, lon: point.lon,
      label: photoCue.mode === "hide" ? (lang === "ko" ? "사진 숨김" : "Hide photo")
        : photoCue.caption?.trim() || (lang === "ko" ? "사진" : "Photo"),
      color: curColor, tripIndex, photoCue, afterStopId: point.id,
    });
  };

  // A custom point is an independent stop. A block boundary here changes the
  // grouping without inventing a return flight to the user's home.
  let previousPoint: StoryNode | undefined;
  const connectCustomBoundary = (id: string) => {
    if (!previousPoint) return;
    const previousId = previousPoint.customStop?.id ?? previousPoint.stop?.id;
    const key = `${previousId}->${id}`;
    if (edits.transitionOverrides[key] === "stay") {
      previousPoint.transitionKey = key;
      previousPoint.isDefaultReturn = true;
    } else {
      nextTrip();
    }
  };

  const appendCustomStops = (customs: CustomStop[], date: string) => {
    for (const cs of customs) {
      const fromAirport = previousPoint?.customStop?.kind === "airport";
      connectCustomBoundary(cs.id);
      const csId = `custom:${cs.id}`;
      previousPoint = {
        id: csId,
        kind: "custom",
        label: cs.label,
        lat: cs.lat,
        lon: cs.lon,
        color: curColor,
        tripIndex,
        customStop: cs,
        afterStopId: cs.afterStopId,
      };
      nodes.push(previousPoint);
      applyPhoto(cs);
      const start = events.length;
      if (anchor && haversineKm(anchor.lat, anchor.lon, cs.lat, cs.lon) >= 0.2) {
        // Camera tracking follows sceneRole, not the isAir drawing flag.
        const flight = fromAirport || cs.kind === "airport";
        const csRole: SceneRole = cs.kind === "home" && (flight || anchorIsOverseas)
          ? "transit-back" : flight ? "transit-out" : anchorIsOverseas ? "overseas-local" : "korea";
        pushArc(anchor, { lat: cs.lat, lon: cs.lon, label: cs.label }, {
          id: `ev:cs:${cs.id}`,
          date,
          label: cs.label,
          isAir: flight || csRole === "transit-back",
          sceneRole: csRole,
          storyNodeId: csId,
        });
      }
      const point = { lat: cs.lat, lon: cs.lon, label: cs.label };
      if (events.length === start && photoCueByAfter.has(cs.id)) {
        events.push({ id: `ev:cs:${cs.id}`, kind: "overseas-stay", date, tripIndex, color: curColor,
          label: cs.label, from: point, to: point, coords: [[cs.lat, toPacificLon(cs.lon)]],
          isAir: false, distKm: 0, storyNodeId: csId });
      }
      if (events.length > start) events[start].activePhoto = activePhoto;
      anchor = point;
      if (cs.kind === "home") {
        anchorIsOverseas = false;
        resetOsTrip();
      }
    }
  };

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    const preceding = customByAfter.get(beforeVisitKey(stop.id));
    if (preceding) appendCustomStops(preceding, stop.startDate);
    const incoming = previousPoint?.customStop;
    if (incoming) connectCustomBoundary(stop.id);
    const customs = customByAfter.get(stop.id) ?? [];
    const nextStop = stops[i + 1];
    const eventsStartIdx = events.length;

    const stampPhoto = () => {
      for (let ei = eventsStartIdx; ei < events.length; ei++) {
        events[ei].activePhoto = activePhoto;
      }
    };

    const visitNodeId = `node:${stop.id}`;
    previousPoint = {
      id: visitNodeId,
      kind: "visit",
      label: stop.label,
      lat: stop.lat,
      lon: stop.lon,
      color: curColor,
      tripIndex,
      stop,
    };
    nodes.push(previousPoint);

    applyPhoto(stop);

    if (stop.isHomeRegion) {
      if (incoming && anchor && home) {
        const flight = incoming.kind === "airport" || anchorIsOverseas;
        pushArc(anchor, home, {
          id: `ev:pre-home:${stop.id}`, date: stop.startDate, label: home.label,
          isAir: flight, sceneRole: flight ? "transit-back" : "korea",
          storyNodeId: visitNodeId,
        });
      }
      // Home region: NO route line drawn, counted only in HUD statistics
      events.push({
        id: `ev:home-local:${stop.id}`,
        kind: "home-local",
        sceneRole: stop.isOverseas ? "overseas-local" : "korea",
        date: stop.startDate,
        endDate: stop.endDate,
        tripIndex,
        color: curColor,
        label: stop.label,
        subtitle: lang === "ko" ? `${stop.label} 기록` : `${stop.label} visit`,
        from: { lat: home?.lat ?? stop.lat, lon: home?.lon ?? stop.lon, label: home?.label ?? stop.label },
        to: { lat: stop.lat, lon: stop.lon, label: stop.label },
        coords: [[home?.lat ?? stop.lat, toPacificLon(home?.lon ?? stop.lon)]],
        isAir: false,
        distKm: 0,
        stop,
        storyNodeId: visitNodeId,
        statsCc: stop.cc,
        statsCountryLabel: stop.countryLabel,
        statsRegionKey: stop.regionKey,
        statsRegionLabel: stop.label,
        statsIsKorea: stop.isKorea,
        statsIsOverseas: stop.isOverseas,
        statsCountVisit: true,
        statsChecklistCount: stop.checklistCount,
        statsSpeciesKeys: stop.speciesKeys,
      });
      // Leaving home region starts from home if home is set
      if (home) {
        anchor = { lat: home.lat, lon: home.lon, label: home.label };
        anchorIsOverseas = !homeIsKorea;
        resetOsTrip();
      }
    } else if (anchor) {
      const dist = haversineKm(anchor.lat, anchor.lon, stop.lat, stop.lon);
      let sceneRole: SceneRole = "korea";
      if (stop.isOverseas) {
        if (!anchorIsOverseas) {
          resetOsTrip();
          sceneRole = "transit-out";
        } else {
          sceneRole = "overseas-local";
        }
        addStopToOsTrip(stop);
      } else if (anchorIsOverseas) {
        sceneRole = "transit-back";
        resetOsTrip();
      }
      if (incoming?.kind === "airport") sceneRole = stop.isOverseas ? "transit-out" : "transit-back";
      const isAir = sceneRole === "transit-out" || sceneRole === "transit-back" || stop.isJeju || dist > 500;
      const subtitle = stop.isOverseas
        ? lang === "ko"
          ? `${stop.stayDays}일 · ${stop.speciesCount}종`
          : `${stop.stayDays}d · ${stop.speciesCount} species`
        : undefined;
      pushArc(anchor, { lat: stop.lat, lon: stop.lon, label: stop.label }, {
        id: `ev:to:${stop.id}`,
        date: stop.startDate,
        endDate: stop.endDate,
        label: stop.label,
        subtitle,
        isAir,
        sceneRole,
        stop,
        storyNodeId: visitNodeId,
        countVisit: true,
        overseasTripSpecies: stop.isOverseas ? osTripSpecies.size : undefined,
        overseasTripChecklists: stop.isOverseas ? osTripChecklists : undefined,
      });
      anchor = { lat: stop.lat, lon: stop.lon, label: stop.label };
      anchorIsOverseas = stop.isOverseas;
    } else {
      // First stop without home (e.g. starting in Antarctica)
      if (stop.isOverseas) {
        resetOsTrip();
        addStopToOsTrip(stop);
      }
      events.push({
        id: `ev:stay:${stop.id}`,
        kind: "overseas-stay",
        sceneRole: stop.isOverseas ? "overseas-local" : "korea",
        date: stop.startDate,
        endDate: stop.endDate,
        tripIndex,
        color: curColor,
        label: stop.label,
        subtitle: stop.isOverseas
          ? lang === "ko"
            ? `${stop.stayDays}일 · ${stop.speciesCount}종`
            : `${stop.stayDays}d · ${stop.speciesCount} species`
          : undefined,
        from: { lat: stop.lat, lon: stop.lon, label: stop.label },
        to: { lat: stop.lat, lon: stop.lon, label: stop.label },
        coords: [[stop.lat, toPacificLon(stop.lon)]],
        isAir: false,
        distKm: 0,
        stop,
        storyNodeId: visitNodeId,
        statsCc: stop.cc,
        statsCountryLabel: stop.countryLabel,
        statsRegionKey: stop.regionKey,
        statsRegionLabel: stop.label,
        statsIsKorea: stop.isKorea,
        statsIsOverseas: stop.isOverseas,
        statsCountVisit: true,
        statsChecklistCount: stop.checklistCount,
        statsSpeciesKeys: stop.speciesKeys,
        overseasTripSpecies: stop.isOverseas ? osTripSpecies.size : undefined,
        overseasTripChecklists: stop.isOverseas ? osTripChecklists : undefined,
      });
      anchor = { lat: stop.lat, lon: stop.lon, label: stop.label };
      anchorIsOverseas = stop.isOverseas;
    }

    // Handle user-inserted custom stops after this stop
    if (customs.length > 0) {
      stampPhoto();
      appendCustomStops(customs, stop.endDate);
      continue;
    }

    if (!nextStop) {
      if (home && edits.endAtHome && !stop.isHomeRegion && anchor) {
        pushArc(anchor, { lat: home.lat, lon: home.lon, label: home.label }, {
          id: `ev:ret:end`,
          date: stop.endDate,
          label: home.label,
          isAir: stop.isOverseas || stop.isJeju,
          sceneRole: stop.isOverseas ? "transit-back" : "korea",
          storyNodeId: "home:end",
        });
        nodes.push({
          id: "home:end",
          kind: "home-end",
          label: home.label,
          lat: home.lat,
          lon: home.lon,
          color: curColor,
          tripIndex,
        });
      }
      stampPhoto();
      continue;
    }

    if (customByAfter.has(beforeVisitKey(nextStop.id))) {
      stampPhoto();
      continue;
    }

    // Decide whether to return home between `stop` and `nextStop`
    const tKey = `${stop.id}->${nextStop.id}`;
    const override = edits.transitionOverrides[tKey];
    const gap = dayDiff(stop.endDate, nextStop.startDate);
    let defaultReturn = false;

    if (stop.isOverseas && nextStop.isOverseas) {
      defaultReturn = gap > 21;
    } else if (stop.isKorea && nextStop.isKorea) {
      // Consecutive days at the same non-Seoul Korean place stay there (date ticks up, return home later)
      const samePlaceConsecutive = !stop.isHomeRegion && stop.regionKey === nextStop.regionKey && gap <= 1;
      defaultReturn = stop.endDate !== nextStop.startDate && !samePlaceConsecutive;
    } else {
      // Korea <-> Overseas always returns home unless user toggles direct connection
      defaultReturn = true;
    }

    const doReturnHome = override === "home" ? true : override === "stay" ? false : defaultReturn;

    if (doReturnHome) {
      if (home && !stop.isHomeRegion && anchor) {
        pushArc(anchor, { lat: home.lat, lon: home.lon, label: home.label }, {
          id: `ev:ret:${tKey}`,
          date: stop.endDate,
          label: home.label,
          isAir: stop.isOverseas || stop.isJeju,
          sceneRole: stop.isOverseas ? "transit-back" : "korea",
          storyNodeId: `home:ret:${tKey}`,
        });
      }
      if (home) {
        nodes.push({
          id: `home:ret:${tKey}`,
          kind: "home-return",
          label: home.label,
          lat: home.lat,
          lon: home.lon,
          color: curColor,
          tripIndex,
          transitionKey: tKey,
          isDefaultReturn: defaultReturn,
          afterStopId: stop.id,
        });
        anchor = { lat: home.lat, lon: home.lon, label: home.label };
        anchorIsOverseas = false;
      }
      nextTrip();
      resetOsTrip();
    } else {
      previousPoint.transitionKey = tKey;
      previousPoint.isDefaultReturn = defaultReturn;
    }
    stampPhoto();
  }

  // Re-insert hidden nodes in chronological order so users can see & restore them in place
  for (const hn of hiddenNodes) {
    const hnDate = hn.stop?.startDate ?? "";
    let insertIdx = nodes.findIndex(n => n.kind === "visit" && n.stop && n.stop.startDate > hnDate);
    if (insertIdx < 0) {
      const endIdx = nodes.findIndex(n => n.kind === "home-end");
      insertIdx = endIdx >= 0 ? endIdx : nodes.length;
    }
    nodes.splice(insertIdx, 0, hn);
  }

  return {
    stops,
    nodes,
    events,
    skippedNoCoords,
    stats: computeCumulativeHudStats(events, events.length - 1, lang),
    monthOptions,
    firstIsOverseas,
  };
}

export function sliceStoryByMonth(story: RouteStory, month: string, lang: Lang): RouteStory {
  if (!month) return story;
  const prefix = `${month}-`;
  const monthHiddenNodes = story.nodes.filter(
    n => n.kind === "hidden" && n.stop && (n.stop.startDate.startsWith(prefix) || n.stop.endDate.startsWith(prefix)),
  );
  const stops = story.stops.filter(s => s.startDate.startsWith(prefix) || s.endDate.startsWith(prefix));
  if (!stops.length) {
    return {
      ...story,
      stops: [],
      nodes: monthHiddenNodes,
      events: [],
      stats: { totalSpecies: 0, totalChecklists: 0, totalDistanceKm: 0, koreaSpecies: 0, koreaRegions: [], overseasCountries: [], countryStats: {} },
    };
  }
  const stopIds = new Set(stops.map(s => s.id));
  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < story.nodes.length; i++) {
    const n = story.nodes[i];
    if (n.kind === "visit" && n.stop && stopIds.has(n.stop.id)) {
      if (firstIdx < 0) firstIdx = i;
      lastIdx = i;
    }
  }
  let startIdx = firstIdx;
  while (startIdx > 0) {
    const prev = story.nodes[startIdx - 1];
    if (prev.kind === "visit") break;
    startIdx -= 1;
    if (prev.kind === "home-start" || prev.kind === "home-return") break;
  }
  let endIdx = lastIdx;
  while (endIdx < story.nodes.length - 1) {
    const next = story.nodes[endIdx + 1];
    if (next.kind === "visit") break;
    endIdx += 1;
    if (next.kind === "home-return" || next.kind === "home-end") break;
  }
  const sliced = story.nodes.slice(startIdx, endIdx + 1).filter(n => {
    if (n.kind !== "hidden") return true;
    return Boolean(n.stop && (n.stop.startDate.startsWith(prefix) || n.stop.endDate.startsWith(prefix)));
  });
  const seenIds = new Set(sliced.map(n => n.id));
  const nodes = [...sliced];
  for (const hn of monthHiddenNodes) {
    if (seenIds.has(hn.id)) continue;
    const hnDate = hn.stop?.startDate ?? "";
    const insertIdx = nodes.findIndex(n => n.kind === "visit" && n.stop && n.stop.startDate > hnDate);
    if (insertIdx < 0) {
      const endHomeIdx = nodes.findIndex(n => n.kind === "home-end");
      nodes.splice(endHomeIdx >= 0 ? endHomeIdx : nodes.length, 0, hn);
    } else {
      nodes.splice(insertIdx, 0, hn);
    }
    seenIds.add(hn.id);
  }
  const nodeIds = new Set(nodes.map(n => n.id));
  const events = story.events.filter(
    ev => (ev.storyNodeId && nodeIds.has(ev.storyNodeId)) || (ev.stop && stopIds.has(ev.stop.id)),
  );
  return {
    ...story,
    stops,
    nodes,
    events,
    stats: computeCumulativeHudStats(events, events.length - 1, lang),
  };
}
