import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  BedDouble,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  Focus,
  Frame,
  Globe,
  Home,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  Smartphone,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useLang } from "../lib/i18n";
import type { ChecklistVisit } from "../lib/life-list";
import {
  loadRoutesMapStyle,
  MAP_STYLES,
  previewTileUrl,
  ROUTES_MAP_STYLE_KEY,
  toPacificLon,
  type MapStyleId,
} from "../lib/map-styles";
import { loadNumberPref, loadPref, matchesSelectedYears, savePref } from "../lib/prefs";
import {
  buildRouteStory,
  computeCumulativeHudStats,
  defaultRouteEdits,
  loadRouteEdits,
  saveRouteEdits,
  sliceStoryByMonth,
  type CustomStop,
  type CustomStopKind,
  type RouteDetailMode,
  type RouteEdits,
  type StoryNode,
} from "../lib/route-engine";
import { resolveRegionForChecklist } from "../lib/regions-kr";
import {
  exportRouteVideo,
  prewarmLeafletTilesForPlan,
  ROUTE_FONT_PRESETS,
  type RouteFontPresetId,
} from "../lib/route-video";
import {
  buildGlobeFrameDataFromPlan,
  buildStaticGlobeFrameData,
  globeDistanceToApproxZoom,
  GlobeRenderer,
  GlobeTileStore,
  normalizeLon,
  sampleGlobeCameraFromPlan,
  unprojectGlobeScreen,
  zoomToGlobeDistance,
  type GlobeBasis,
} from "../lib/route-globe";
import {
  buildPlaybackPlan,
  easeEventProgress,
  easeInOutCubic,
  sampleCamera,
  sliceCoordsProgress,
} from "../lib/route-playback";
import type { VideoAbortHandle } from "../lib/video-export";
import { VideoDurationDialog } from "./video-duration-dialog";

// Detailed country/region breakdown HUD is kept in code and hidden so the 9:16 map stays clean and wide.
const SHOW_DETAILED_STATS_HUD = false;
const ROUTE_DURATION_PRESETS = [10, 15, 20, 30, 45, 60];

type PickTarget =
  | { kind: "home" }
  | { kind: "new-stop"; afterStopId: string; stopKind: CustomStopKind; label: string }
  | { kind: "edit-stop"; stopId: string; label: string };

type InsertDraft = {
  afterStopId: string;
  stopKind: CustomStopKind;
  label: string;
};

type MobilePane = "list" | "map";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function makeCustomMarkerIcon(kind: CustomStopKind) {
  const cls = kind === "stay" ? "is-stay" : kind === "home" ? "is-home" : "";
  const glyph = kind === "stay" ? "숙" : kind === "home" ? "집" : "경";
  return Leaflet.divIcon({
    className: "routes-map-icon",
    html: `<span class="routes-marker-custom ${cls}">${glyph}</span>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function formatDateRange(start: string, end: string): string {
  return start === end ? start : `${start} ~ ${end}`;
}

export default function LifeListRoutes({
  checklists,
  isFullExport,
  country,
  year,
  onUploadFile,
}: {
  checklists?: ChecklistVisit[];
  isFullExport: boolean;
  country: string;
  year: string;
  onUploadFile?: (file: File) => void;
}) {
  const { lang, isKo, L } = useLang();
  const [edits, setEdits] = useState<RouteEdits>(() => loadRouteEdits());
  const [appliedEdits, setAppliedEdits] = useState<RouteEdits | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [scrollNodeId, setScrollNodeId] = useState<{ id: string; seq: number } | null>(null);
  const [pickTarget, setPickTarget] = useState<PickTarget | null>(null);
  const [insertDraft, setInsertDraft] = useState<InsertDraft | null>(null);
  const [showHomeMenu, setShowHomeMenu] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("list");
  const [mapStyle, setMapStyle] = useState<MapStyleId>(loadRoutesMapStyle);
  const [styleModalOpen, setStyleModalOpen] = useState(false);
  const [phoneFrame, setPhoneFrame] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  // Playback & Video state
  const [playMs, setPlayMs] = useState<number | null>(null); // null = full static overview
  const [playing, setPlaying] = useState(false);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(() =>
    Math.round(loadNumberPref("routes.videoDurationSec", 20, 3, 120)),
  );
  const [dotScale, setDotScale] = useState(() => loadNumberPref("routes.dotScale", 1, 0.4, 2.2));
  const [lineScale, setLineScale] = useState(() => loadNumberPref("routes.lineScale", 1, 0.4, 2.5));
  const [fontScale, setFontScale] = useState(() => loadNumberPref("routes.fontScale", 1, 1, 2));
  const [fontPreset, setFontPreset] = useState<RouteFontPresetId>(() =>
    loadPref(
      "routes.fontPreset",
      "source",
      (v): v is RouteFontPresetId => typeof v === "string" && v in ROUTE_FONT_PRESETS,
    ),
  );
  const [viewMode, setViewMode] = useState<"2d" | "globe">(() =>
    loadPref("routes.viewMode", "2d", (v): v is "2d" | "globe" => v === "2d" || v === "globe"),
  );
  const [detailMode, setDetailMode] = useState<RouteDetailMode>(() =>
    loadPref("routes.detailMode", "detailed", (v): v is RouteDetailMode => v === "detailed" || v === "summary"),
  );
  const [globeTick, setGlobeTick] = useState(0);
  const [videoState, setVideoState] = useState<{ phase: "prep" | "record"; progress: number } | null>(null);
  const [reelsGuide, setReelsGuide] = useState(false);
  const [playPrepProgress, setPlayPrepProgress] = useState<number | null>(null);
  const playPrepAbortRef = useRef<VideoAbortHandle | null>(null);
  const playPreloadedKeyRef = useRef<string>("");
  const globePreloadedCapZRef = useRef<number>(12);
  const playRafRef = useRef<number | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const globeCanvasRef = useRef<HTMLCanvasElement>(null);
  const globeRendererRef = useRef<GlobeRenderer | null>(null);
  const globeStoreRef = useRef<GlobeTileStore | null>(null);
  const globeLastBasisRef = useRef<GlobeBasis | null>(null);
  const globeCamRef = useRef<{ lat: number; lon: number; camD: number }>({ lat: 36.3, lon: 127.8, camD: 2.35 });
  const globeDragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const mapHostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const tileRef = useRef<Leaflet.TileLayer | null>(null);
  const dotLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const arcLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const styleDialogRef = useRef<HTMLDialogElement>(null);
  const filePickerRef = useRef<HTMLInputElement>(null);
  const nodeElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const videoAbortRef = useRef<VideoAbortHandle | null>(null);
  const pickTargetRef = useRef<PickTarget | null>(null);
  pickTargetRef.current = pickTarget;

  useEffect(() => {
    saveRouteEdits(edits);
  }, [edits]);

  useEffect(() => {
    savePref("routes.videoDurationSec", videoDurationSec);
  }, [videoDurationSec]);

  useEffect(() => {
    savePref("routes.dotScale", dotScale);
  }, [dotScale]);

  useEffect(() => {
    savePref("routes.lineScale", lineScale);
  }, [lineScale]);

  useEffect(() => {
    savePref("routes.fontScale", fontScale);
  }, [fontScale]);

  useEffect(() => {
    savePref("routes.fontPreset", fontPreset);
  }, [fontPreset]);

  useEffect(() => {
    savePref("routes.viewMode", viewMode);
  }, [viewMode]);

  useEffect(() => {
    savePref("routes.detailMode", detailMode);
  }, [detailMode]);

  useEffect(() => {
    return () => {
      globeRendererRef.current?.dispose();
      globeRendererRef.current = null;
      globeStoreRef.current?.dispose();
      globeStoreRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (viewMode === "globe") {
      if (!globeStoreRef.current) globeStoreRef.current = new GlobeTileStore();
      if (!globeRendererRef.current) globeRendererRef.current = new GlobeRenderer();
      setGlobeTick(t => t + 1);
    } else if (globeRendererRef.current) {
      globeRendererRef.current.dispose();
      globeRendererRef.current = null;
      globeLastBasisRef.current = null;
    }
  }, [viewMode]);

  useEffect(() => {
    return () => {
      if (videoAbortRef.current) {
        videoAbortRef.current.cancelled = true;
        videoAbortRef.current.stop?.();
        videoAbortRef.current = null;
      }
    };
  }, []);

  const filteredChecklists = useMemo(() => {
    const src = checklists ?? [];
    return src.filter(c => {
      if (year && !matchesSelectedYears(c.date, year)) return false;
      if (country && (c.cc || "").toUpperCase() !== country) return false;
      return true;
    });
  }, [checklists, country, year]);

  const fullStory = useMemo(
    () => buildRouteStory(filteredChecklists, edits, lang, detailMode),
    [filteredChecklists, edits, lang, detailMode],
  );

  const story = useMemo(
    () => sliceStoryByMonth(fullStory, selectedMonth, lang),
    [fullStory, selectedMonth, lang],
  );

  const fullGenerated = useMemo(
    () => (appliedEdits ? buildRouteStory(filteredChecklists, appliedEdits, lang, detailMode) : null),
    [appliedEdits, filteredChecklists, lang, detailMode],
  );

  const generated = useMemo(
    () => (fullGenerated ? sliceStoryByMonth(fullGenerated, selectedMonth, lang) : null),
    [fullGenerated, selectedMonth, lang],
  );

  const isDirty = useMemo(
    () => Boolean(appliedEdits && JSON.stringify(appliedEdits) !== JSON.stringify(edits)),
    [appliedEdits, edits],
  );

  useEffect(() => {
    if (selectedMonth && !fullStory.monthOptions.some(([m]) => m === selectedMonth)) {
      setSelectedMonth("");
    }
  }, [fullStory.monthOptions, selectedMonth]);

  const playbackPlan = useMemo(
    () =>
      generated && generated.events.length
        ? buildPlaybackPlan(generated, edits.home, videoDurationSec, 360, 640, detailMode)
        : null,
    [generated, edits.home, videoDurationSec, detailMode],
  );

  // Reset playback when generated events change
  useEffect(() => {
    if (playPrepAbortRef.current) {
      playPrepAbortRef.current.cancelled = true;
      playPrepAbortRef.current = null;
    }
    setPlayPrepProgress(null);
    playPreloadedKeyRef.current = "";
    setPlaying(false);
    setPlayMs(null);
  }, [generated]);

  // Continuous requestAnimationFrame playback loop
  useEffect(() => {
    if (!playing || !playbackPlan) return;
    playStartWallRef.current = performance.now();
    playStartOffsetRef.current = playMs !== null && playMs < playbackPlan.totalMs ? playMs : 0;

    const tick = (now: number) => {
      const nextMs = playStartOffsetRef.current + (now - playStartWallRef.current);
      if (nextMs >= playbackPlan.totalMs) {
        setPlayMs(playbackPlan.totalMs);
        setPlaying(false);
        return;
      }
      setPlayMs(nextMs);
      playRafRef.current = window.requestAnimationFrame(tick);
    };
    playRafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (playRafRef.current !== null) {
        window.cancelAnimationFrame(playRafRef.current);
        playRafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, playbackPlan]);

  // Follow dynamic camera while playing or scrubbing (in globe mode, pre-position Leaflet at finale overview so 2D tiles load before the dissolve!)
  useEffect(() => {
    if (playMs === null || !playbackPlan) return;
    const m = mapRef.current;
    if (!m) return;
    if (viewMode === "globe") {
      const ov = playbackPlan.overview;
      const hostW = mapHostRef.current?.clientWidth || 360;
      const zoomAdjust = Math.log2(Math.max(0.5, hostW / 360));
      m.setView([ov.lat, ov.pacLon], ov.zoom + zoomAdjust, { animate: false });
      return;
    }
    const cam = sampleCamera(playbackPlan, playMs);
    m.setView([cam.lat, cam.pacLon], cam.zoom, { animate: false });
  }, [playMs, playbackPlan, viewMode]);

  const activeUpToIdx = useMemo(() => {
    if (!generated || !generated.events.length) return -1;
    if (playMs === null || !playbackPlan) return generated.events.length - 1;
    let last = -1;
    for (let i = 0; i < playbackPlan.timedEvents.length; i++) {
      if (playMs >= playbackPlan.timedEvents[i].startMs) last = i;
    }
    return last;
  }, [generated, playMs, playbackPlan]);

  const hudStats = useMemo(() => {
    if (generated && generated.events.length) {
      return computeCumulativeHudStats(generated.events, activeUpToIdx, lang);
    }
    return story.stats;
  }, [generated, activeUpToIdx, story.stats, lang]);

  const liveDistanceKm = useMemo(() => {
    if (!generated || !generated.events.length) return story.stats.totalDistanceKm;
    if (playMs === null || !playbackPlan) return hudStats.totalDistanceKm;
    let total = 0;
    for (let i = 0; i < playbackPlan.timedEvents.length; i++) {
      const te = playbackPlan.timedEvents[i];
      if (playMs < te.startMs || te.ev.kind !== "arc") continue;
      if (playMs >= te.endMs) {
        total += te.ev.distKm;
      } else {
        const u = Math.max(0, Math.min(1, (playMs - te.startMs) / Math.max(1, te.endMs - te.startMs)));
        total += te.ev.distKm * easeEventProgress(te.ev, u);
      }
    }
    return total;
  }, [generated, playMs, playbackPlan, hudStats.totalDistanceKm, story.stats.totalDistanceKm]);

  const activeEvent = useMemo(() => {
    if (!generated || !generated.events.length || activeUpToIdx < 0) return null;
    return generated.events[activeUpToIdx];
  }, [generated, activeUpToIdx]);

  const finaleFadeU = useMemo(() => {
    if (playMs === null || !playbackPlan) return 0;
    const finaleStart = playbackPlan.introMs + playbackPlan.revealMs;
    if (playMs < finaleStart) return 0;
    return easeInOutCubic((playMs - finaleStart) / Math.max(1, playbackPlan.finaleZoomMs));
  }, [playMs, playbackPlan]);

  const globeFinaleMapBlend = useMemo(() => {
    if (viewMode !== "globe" || playMs === null || finaleFadeU <= 0.56) return 0;
    return easeInOutCubic(Math.min(1, (finaleFadeU - 0.56) / 0.38));
  }, [viewMode, playMs, finaleFadeU]);

  const showPolarFade = useMemo(() => {
    if (viewMode === "globe") return globeFinaleMapBlend > 0.01;
    if (finaleFadeU > 0.01) return true;
    if (playMs === null && generated) return true;
    return false;
  }, [viewMode, globeFinaleMapBlend, finaleFadeU, playMs, generated]);

  const finaleTitle = useMemo(() => {
    const src = generated ?? story;
    const first = src.events[0]?.date ?? "";
    const last = src.events[src.events.length - 1]?.date ?? "";
    const fy = first.slice(0, 4);
    const ly = last.slice(0, 4);
    return fy && ly && fy !== ly ? `${fy} – ${ly}` : ly || "LiferAtlas";
  }, [generated, story]);

  // Most recent actual visit stop (ignores return-home legs so "집" never appears in top-left HUD)
  const activeDisplayStop = useMemo(() => {
    if (!generated || !generated.events.length || activeUpToIdx < 0) return null;
    for (let i = activeUpToIdx; i >= 0; i--) {
      const s = generated.events[i].stop;
      if (s) return s;
    }
    return null;
  }, [generated, activeUpToIdx]);

  const krHomeCandidates = useMemo(() => {
    const seen = new Map<string, ChecklistVisit>();
    for (const c of checklists ?? []) {
      if (typeof c.lat !== "number" || typeof c.lon !== "number") continue;
      const key = c.locId || `${c.lat.toFixed(4)},${c.lon.toFixed(4)}`;
      if (!seen.has(key)) seen.set(key, c);
    }
    return [...seen.values()].sort((a, b) => {
      const ah = /집|home/i.test(a.loc) ? 0 : 1;
      const bh = /집|home/i.test(b.loc) ? 0 : 1;
      if (ah !== bh) return ah - bh;
      const akr = a.cc === "KR" ? 0 : 1;
      const bkr = b.cc === "KR" ? 0 : 1;
      if (akr !== bkr) return akr - bkr;
      return a.loc.localeCompare(b.loc, "ko");
    });
  }, [checklists]);

  useEffect(() => {
    if (!scrollNodeId) return;
    const timer = window.setTimeout(() => {
      const el = nodeElMapRef.current.get(scrollNodeId.id);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [scrollNodeId]);

  useEffect(() => {
    const el = styleDialogRef.current;
    if (!el) return;
    if (styleModalOpen && !el.open) el.showModal();
    else if (!styleModalOpen && el.open) el.close();
  }, [styleModalOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (styleModalOpen || videoModalOpen) return;
        if (pickTarget) {
          setPickTarget(null);
          return;
        }
        if (fullscreen && !document.fullscreenElement) setFullscreen(false);
      }
    };
    const syncNative = () => {
      if (!document.fullscreenElement && panelRef.current?.dataset.nativeFs === "1") {
        delete panelRef.current.dataset.nativeFs;
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", syncNative);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", syncNative);
    };
  }, [fullscreen, pickTarget, styleModalOpen, videoModalOpen]);

  useEffect(() => {
    const el = panelRef.current;
    if (fullscreen) {
      if (el?.requestFullscreen && document.fullscreenElement !== el) {
        el.requestFullscreen()
          .then(() => {
            if (el) el.dataset.nativeFs = "1";
          })
          .catch(() => {});
      }
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      if (el) delete el.dataset.nativeFs;
    }
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 60);
    return () => window.clearTimeout(timer);
  }, [fullscreen]);

  useEffect(() => {
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 80);
    return () => window.clearTimeout(timer);
  }, [mobilePane, phoneFrame]);

  const handleMapClickForPick = useCallback((lat: number, lon: number) => {
    const target = pickTargetRef.current;
    if (!target) return;
    const roundedLat = Math.round(lat * 100000) / 100000;
    const normLon = Math.round((((((lon + 180) % 360) + 360) % 360) - 180) * 100000) / 100000;

    if (target.kind === "home") {
      setEdits(prev => ({
        ...prev,
        home: { label: prev.home?.label || "집", lat: roundedLat, lon: normLon },
      }));
    } else if (target.kind === "new-stop") {
      const stop: CustomStop = {
        id: `cs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        afterStopId: target.afterStopId,
        kind: target.stopKind,
        label:
          target.label.trim() ||
          (target.stopKind === "stay" ? "숙소" : target.stopKind === "home" ? "집" : "경유지"),
        lat: roundedLat,
        lon: normLon,
      };
      setEdits(prev => ({ ...prev, customStops: [...prev.customStops, stop] }));
      setInsertDraft(null);
    } else if (target.kind === "edit-stop") {
      setEdits(prev => ({
        ...prev,
        customStops: prev.customStops.map(s =>
          s.id === target.stopId ? { ...s, lat: roundedLat, lon: normLon } : s,
        ),
      }));
    }
    setPickTarget(null);
    setMobilePane("list");
  }, []);

  useLayoutEffect(() => {
    if (!mapHostRef.current) return;
    const m = Leaflet.map(mapHostRef.current, {
      attributionControl: false,
      zoomControl: false,
      worldCopyJump: false,
      minZoom: 0.8,
      zoomSnap: 0,
      zoomDelta: 1,
    });
    mapRef.current = m;
    arcLayerRef.current = Leaflet.layerGroup().addTo(m);
    dotLayerRef.current = Leaflet.layerGroup().addTo(m);

    m.on("click", (e: Leaflet.LeafletMouseEvent) => {
      if (pickTargetRef.current) {
        handleMapClickForPick(e.latlng.lat, e.latlng.lng);
        return;
      }
      setSelectedEventId(null);
      setSelectedNodeId(null);
    });

    m.setView([36.3, 127.8], 6.5, { animate: false });
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(mapHostRef.current);
    return () => {
      ro.disconnect();
      tileRef.current = null;
      dotLayerRef.current = null;
      arcLayerRef.current = null;
      m.remove();
      mapRef.current = null;
    };
  }, [handleMapClickForPick]);

  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    tileRef.current?.remove();
    const cfg = MAP_STYLES[mapStyle];
    const layer = Leaflet.tileLayer(cfg.url, {
      maxZoom: cfg.maxZoom,
      ...(cfg.maxNativeZoom ? { maxNativeZoom: cfg.maxNativeZoom } : {}),
      ...(cfg.subdomains ? { subdomains: cfg.subdomains } : {}),
      crossOrigin: "anonymous",
      attribution: cfg.attribution,
    });
    layer.addTo(m);
    tileRef.current = layer;
    try {
      localStorage.setItem(ROUTES_MAP_STYLE_KEY, mapStyle);
    } catch {}
  }, [mapStyle]);

  const computeGlobeOverviewCam = useCallback(() => {
    const canvas = globeCanvasRef.current;
    const w = canvas?.clientWidth || 360;
    const h = canvas?.clientHeight || 640;
    const src = generated ?? story;
    const hasOverseas = src.stops.some(s => s.isOverseas);
    if (playbackPlan && hasOverseas) {
      const ov = playbackPlan.overview;
      return {
        lat: ov.lat,
        lon: normalizeLon(ov.pacLon),
        camD: zoomToGlobeDistance(Math.min(ov.zoom, 2.2), ov.lat, w, h),
      };
    }
    if (hasOverseas) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let cnt = 0;
      for (const s of src.stops) {
        if (s.isHomeRegion) continue;
        const phi = (s.lat * Math.PI) / 180;
        const lam = (s.lon * Math.PI) / 180;
        sx += Math.cos(phi) * Math.cos(lam);
        sy += Math.cos(phi) * Math.sin(lam);
        sz += Math.sin(phi);
        cnt++;
      }
      if (cnt > 0) {
        const lat = (Math.atan2(sz, Math.hypot(sx, sy)) * 180) / Math.PI;
        const lon = (Math.atan2(sy, sx) * 180) / Math.PI;
        return { lat: Math.max(-75, Math.min(75, lat)), lon, camD: zoomToGlobeDistance(1.25, lat, w, h) };
      }
    }
    const baseLat = edits.home?.lat ?? 36.3;
    const baseLon = edits.home?.lon ?? 127.8;
    return { lat: baseLat, lon: baseLon, camD: zoomToGlobeDistance(4.2, baseLat, w, h) };
  }, [generated, story, playbackPlan, edits.home]);

  const fitView = useCallback(() => {
    if (viewMode === "globe") {
      globeCamRef.current = computeGlobeOverviewCam();
      setGlobeTick(t => t + 1);
      return;
    }
    const m = mapRef.current;
    if (!m) return;
    const pts: [number, number][] = [];
    const src = generated ?? story;
    for (const s of src.stops) {
      if (s.isHomeRegion) continue;
      pts.push([s.lat, toPacificLon(s.lon)]);
    }
    if (edits.home) {
      pts.push([edits.home.lat, toPacificLon(edits.home.lon)]);
    }
    if (!pts.length && edits.home) {
      m.setView([edits.home.lat, toPacificLon(edits.home.lon)], 10, { animate: false });
      return;
    }
    if (!pts.length) return;
    const bounds = Leaflet.latLngBounds(pts.map(p => Leaflet.latLng(p[0], p[1])));
    if (bounds.isValid()) {
      m.fitBounds(bounds, { padding: [36, 48], maxZoom: 10, animate: false });
    }
  }, [viewMode, computeGlobeOverviewCam, generated, story, edits.home]);

  const fitKeyRef = useRef("");
  useEffect(() => {
    const key = `${country}|${year}|${selectedMonth}|${story.stops.length}`;
    if (fitKeyRef.current === key) return;
    fitKeyRef.current = key;
    if (story.stops.length) {
      if (viewMode === "globe") {
        globeCamRef.current = computeGlobeOverviewCam();
        setGlobeTick(t => t + 1);
      } else {
        fitView();
      }
    }
  }, [country, year, selectedMonth, story.stops.length, viewMode, computeGlobeOverviewCam, fitView]);

  const globeModeFitRef = useRef(false);
  useEffect(() => {
    if (viewMode === "globe" && !globeModeFitRef.current) {
      globeModeFitRef.current = true;
      globeCamRef.current = computeGlobeOverviewCam();
      setGlobeTick(t => t + 1);
    } else if (viewMode !== "globe") {
      globeModeFitRef.current = false;
    }
  }, [viewMode, computeGlobeOverviewCam]);

  // Attach resize observer & non-passive wheel zoom handler to the 3D globe canvas
  useEffect(() => {
    if (viewMode !== "globe") return;
    const canvas = globeCanvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => setGlobeTick(t => t + 1));
    ro.observe(canvas);
    const onWheel = (e: WheelEvent) => {
      if (playMs !== null) return;
      e.preventDefault();
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      const maxD = zoomToGlobeDistance(0.2, 0, w, h);
      const cur = globeCamRef.current;
      const distFromSurface = Math.max(0.0025, (cur.camD - 1) * Math.exp(e.deltaY * 0.0014));
      cur.camD = Math.max(1.0025, Math.min(maxD, 1 + distFromSurface));
      setGlobeTick(t => t + 1);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [viewMode, playMs]);

  // Pre-warm globe base & initial scene detail tiles as soon as a playback plan is ready
  useEffect(() => {
    if (viewMode !== "globe" || !playbackPlan) return;
    const store = globeStoreRef.current;
    if (!store) return;
    const bump = () => setGlobeTick(t => t + 1);
    store.ensureBaseTiles(mapStyle, bump);
    const first = playbackPlan.samples[0];
    if (first && first.zoom >= 1.9) {
      store.ensureDetailTiles(mapStyle, first.lat, normalizeLon(first.pacLon), first.zoom, bump);
    }
  }, [viewMode, mapStyle, playbackPlan]);

  // Render 3D globe frame (static interactive orbit or synchronized playback)
  useEffect(() => {
    if (viewMode !== "globe") return;
    const canvas = globeCanvasRef.current;
    const renderer = globeRendererRef.current;
    const store = globeStoreRef.current;
    if (!canvas || !renderer || !store) return;

    const cssW = Math.max(1, canvas.clientWidth);
    const cssH = Math.max(1, canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(cssW * dpr);
    const ch = Math.round(cssH * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let camLat: number;
    let camLon: number;
    let camD: number;
    let approxZoom: number;
    let arcs;
    let dots;
    let pulses;

    if (playMs !== null && playbackPlan) {
      const baseCam = sampleCamera(playbackPlan, playMs);
      const gCam = sampleGlobeCameraFromPlan(playbackPlan, playMs, cw, ch, baseCam);
      camLat = gCam.camLat;
      camLon = gCam.camLon;
      camD = gCam.camD;
      approxZoom = gCam.zoom;
      const fd = buildGlobeFrameDataFromPlan(playbackPlan, playMs);
      arcs = fd.arcs;
      dots = fd.dots;
      pulses = fd.pulses;
    } else {
      const cur = globeCamRef.current;
      camLat = cur.lat;
      camLon = cur.lon;
      camD = cur.camD;
      approxZoom = globeDistanceToApproxZoom(camD, camLat, cw, ch);
      const src = generated ?? story;
      const sd = buildStaticGlobeFrameData(src.events, src.stops, selectedEventId, selectedNodeId);
      arcs = sd.arcs;
      dots = sd.dots;
      pulses = undefined;
    }

    const bump = () => setGlobeTick(t => t + 1);
    store.ensureBaseTiles(mapStyle, bump);
    const detailPatch =
      playMs !== null
        ? store.prepareSyncDetailForCamera(mapStyle, camLat, camLon, approxZoom, globePreloadedCapZRef.current) ??
          store.ensureDetailTiles(mapStyle, camLat, camLon, approxZoom, bump)
        : store.ensureDetailTiles(mapStyle, camLat, camLon, approxZoom, bump);

    globeLastBasisRef.current = renderer.renderFrame(ctx, cw, ch, {
      camLat,
      camLon,
      camD,
      isDark: Boolean(MAP_STYLES[mapStyle].isDark),
      baseCanvas: store.getBaseCanvas(),
      baseVersion: store.getBaseVersion(),
      detailPatch,
      arcs,
      dots,
      pulses,
      home: edits.home,
      dotScale,
      lineScale,
      logicalWidth: cssW,
    });
  }, [
    viewMode,
    globeTick,
    mapStyle,
    generated,
    story,
    playMs,
    playbackPlan,
    edits.home,
    selectedEventId,
    selectedNodeId,
    dotScale,
    lineScale,
  ]);

  // Draw dots for non-Seoul region centers + home + custom markers
  useEffect(() => {
    const layer = dotLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    // Group non-Seoul stops by regionKey
    const grouped = new Map<string, { lat: number; lon: number; label: string; isOverseas: boolean; visits: number; species: number; days: number; lastNodeId: string; color?: string }>();
    const visibleStops = generated
      ? generated.events
          .slice(0, activeUpToIdx + 1)
          .map(e => e.stop)
          .filter((s): s is NonNullable<typeof s> => Boolean(s && !s.isHomeRegion))
      : story.stops.filter(s => !s.isHomeRegion);

    for (const s of visibleStops) {
      const prev = grouped.get(s.regionKey);
      const nodeId = `node:${s.id}`;
      if (!prev) {
        grouped.set(s.regionKey, {
          lat: s.lat,
          lon: s.lon,
          label: s.label,
          isOverseas: s.isOverseas,
          visits: 1,
          species: s.speciesCount,
          days: s.stayDays,
          lastNodeId: nodeId,
        });
      } else {
        prev.visits += 1;
        prev.species = Math.max(prev.species, s.speciesCount);
        prev.days += s.stayDays;
        prev.lastNodeId = nodeId;
      }
    }

    for (const g of grouped.values()) {
      const isSel = selectedNodeId === g.lastNodeId;
      const baseRadius = (g.isOverseas ? 3.0 : 2.3) + Math.min(1.2, Math.log2(g.visits) * 0.4) + (isSel ? 1.8 : 0);
      const radius = Math.max(0.8, baseRadius * dotScale);
      const marker = Leaflet.circleMarker([g.lat, toPacificLon(g.lon)], {
        radius,
        color: isSel ? "#ffffff" : "rgba(255,255,255,0.75)",
        weight: isSel ? 1.8 : 0.9,
        fillColor: isSel ? "#fbbf24" : g.isOverseas ? "#a78bfa" : "#38bdf8",
        fillOpacity: 0.95,
      });
      const detail = g.isOverseas
        ? isKo
          ? `${g.visits}회 · ${g.days}일 · 최대 ${g.species}종`
          : `${g.visits}× · ${g.days}d · up to ${g.species} species`
        : isKo
          ? `${g.visits}회 방문`
          : `${g.visits} visits`;
      marker.bindTooltip(
        `<div class="routes-tooltip"><strong>${escapeHtml(g.label)}</strong><br/><span>${escapeHtml(detail)}</span></div>`,
        { direction: "top", offset: [0, -6] },
      );
      marker.on("click", e => {
        if (pickTargetRef.current) {
          handleMapClickForPick(e.latlng.lat, e.latlng.lng);
          return;
        }
        Leaflet.DomEvent.stopPropagation(e);
        setSelectedNodeId(g.lastNodeId);
        setSelectedEventId(null);
        setScrollNodeId({ id: g.lastNodeId, seq: Date.now() });
      });
      marker.addTo(layer);
    }

    if (generated) {
      for (const n of generated.nodes) {
        if (n.kind === "custom" && n.customStop) {
          const cm = Leaflet.marker([n.lat, toPacificLon(n.lon)], {
            icon: makeCustomMarkerIcon(n.customStop.kind),
            zIndexOffset: 460,
          });
          cm.bindTooltip(escapeHtml(n.label), { direction: "top", offset: [0, -10] });
          cm.on("click", e => {
            if (pickTargetRef.current) {
              handleMapClickForPick(e.latlng.lat, e.latlng.lng);
              return;
            }
            Leaflet.DomEvent.stopPropagation(e);
            setSelectedNodeId(n.id);
            setScrollNodeId({ id: n.id, seq: Date.now() });
          });
          cm.addTo(layer);
        }
      }
    }

    if (edits.home) {
      const pacLon = toPacificLon(edits.home.lon);
      // Soft halo dot + crisp small core dot (same minimal style as region dots)
      Leaflet.circleMarker([edits.home.lat, pacLon], {
        radius: Math.max(0.8, 6.5 * dotScale),
        color: "transparent",
        fillColor: "#fef08a",
        fillOpacity: 0.25,
        interactive: false,
      }).addTo(layer);
      const hm = Leaflet.circleMarker([edits.home.lat, pacLon], {
        radius: Math.max(0.8, 3.4 * dotScale),
        color: "rgba(255,255,255,0.9)",
        weight: 1.1,
        fillColor: "#fef08a",
        fillOpacity: 1,
      });
      hm.bindTooltip(escapeHtml(edits.home.label), { direction: "top", offset: [0, -6] });
      hm.addTo(layer);
    }
  }, [story.stops, generated, activeUpToIdx, edits.home, selectedNodeId, dotScale, isKo, handleMapClickForPick]);

  // Draw directional colored curved arcs (progressive draw during playback/scrubbing)
  useEffect(() => {
    const layer = arcLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!generated || !generated.events.length) return;

    const isAnimating = playMs !== null && playbackPlan !== null;
    if (!isAnimating) {
      for (let i = 0; i < generated.events.length; i++) {
        const ev = generated.events[i];
        if (ev.kind !== "arc" || ev.coords.length < 2) continue;
        const isSelected = selectedEventId === ev.id;
        // Soft outer glow line (thin & crisp)
        Leaflet.polyline(ev.coords, {
          color: isSelected ? "#ffffff" : ev.color,
          weight: Math.max(0.4, (isSelected ? 5.2 : 2.8) * lineScale),
          opacity: isSelected ? 0.28 : 0.16,
          lineCap: "round",
          lineJoin: "round",
          interactive: false,
        }).addTo(layer);
        // Bright crisp core line
        const line = Leaflet.polyline(ev.coords, {
          color: isSelected ? "#ffffff" : ev.color,
          weight: Math.max(0.4, (isSelected ? 2.4 : ev.isAir ? 1.2 : 1.1) * lineScale),
          opacity: isSelected ? 1 : 0.88,
          lineCap: "round",
          lineJoin: "round",
        });
        const sub = ev.subtitle ? ` · ${ev.subtitle}` : "";
        line.bindTooltip(
          `<div class="routes-tooltip"><strong>${escapeHtml(ev.from.label)} → ${escapeHtml(ev.to.label)}</strong><br/><span>${escapeHtml(ev.date + sub)}</span></div>`,
          { sticky: true },
        );
        line.on("click", e => {
          if (pickTargetRef.current) {
            handleMapClickForPick(e.latlng.lat, e.latlng.lng);
            return;
          }
          Leaflet.DomEvent.stopPropagation(e);
          setSelectedEventId(ev.id);
          if (ev.storyNodeId) {
            setSelectedNodeId(ev.storyNodeId);
            setScrollNodeId({ id: ev.storyNodeId, seq: Date.now() });
          }
        });
        line.addTo(layer);
      }
      return;
    }

    const isFinale = playMs >= playbackPlan.introMs + playbackPlan.revealMs;
    for (let i = 0; i < playbackPlan.timedEvents.length; i++) {
      const te = playbackPlan.timedEvents[i];
      if (playMs < te.startMs) continue;
      const done = playMs >= te.endMs;
      const rawU = done ? 1 : (playMs - te.startMs) / Math.max(1, te.endMs - te.startMs);
      const eased = easeEventProgress(te.ev, rawU);

      if (te.ev.kind === "arc" && te.ev.coords.length >= 2) {
        const { pts, head } = done
          ? { pts: te.ev.coords, head: te.ev.coords[te.ev.coords.length - 1] }
          : sliceCoordsProgress(te.ev.coords, eased);

        if (pts.length >= 2) {
          // Outer glow (thin halo)
          Leaflet.polyline(pts, {
            color: te.ev.color,
            weight: Math.max(0.4, (done ? (isFinale ? 3.2 : 2.8) : 4.0) * lineScale),
            opacity: done ? (isFinale ? 0.25 : 0.14) : 0.24,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(layer);
          // Bright crisp core
          Leaflet.polyline(pts, {
            color: te.ev.color,
            weight: Math.max(0.4, (done ? (isFinale ? 1.3 : 1.05) : 1.6) * lineScale),
            opacity: done ? (isFinale ? 0.94 : 0.78) : 0.98,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(layer);
          if (!done) {
            Leaflet.polyline(pts, {
              color: "#ffffff",
              weight: Math.max(0.4, 0.6 * lineScale),
              opacity: 0.80,
              lineCap: "round",
              lineJoin: "round",
              interactive: false,
            }).addTo(layer);
          }
        }

        if (!done) {
          Leaflet.circleMarker([head[0], head[1]], {
            radius: Math.max(0.8, (te.ev.isAir ? 5.2 : 4.6) * dotScale),
            color: "transparent",
            fillColor: te.ev.color,
            fillOpacity: 0.24,
            interactive: false,
          }).addTo(layer);
          Leaflet.circleMarker([head[0], head[1]], {
            radius: Math.max(0.8, (te.ev.isAir ? 2.4 : 2.1) * dotScale),
            color: "#ffffff",
            weight: 0.9,
            fillColor: te.ev.color,
            fillOpacity: 1,
            interactive: false,
          }).addTo(layer);
        }
      } else if (!done) {
        const pt = te.ev.coords[0] ?? [te.ev.to.lat, toPacificLon(te.ev.to.lon)];
        Leaflet.circleMarker([pt[0], pt[1]], {
          radius: 3 + rawU * 14,
          color: te.ev.color,
          weight: 1.4,
          opacity: Math.max(0, 1 - rawU),
          fillOpacity: 0,
          interactive: false,
        }).addTo(layer);
      }
    }
  }, [generated, playMs, playbackPlan, selectedEventId, dotScale, lineScale, handleMapClickForPick]);

  const handleGenerate = () => {
    setAppliedEdits(edits);
    setSelectedEventId(null);
    setPlaying(false);
    setPlayMs(null);
    if (window.innerWidth < 1000) setMobilePane("map");
    window.setTimeout(() => fitView(), 80);
  };

  const handleTogglePlay = async () => {
    if (!playbackPlan) return;
    if (playPrepAbortRef.current) {
      playPrepAbortRef.current.cancelled = true;
      playPrepAbortRef.current = null;
      setPlayPrepProgress(null);
      return;
    }
    if (playing) {
      setPlaying(false);
      return;
    }

    const startFromZero = playMs === null || playMs >= playbackPlan.totalMs;
    const planKey = `${mapStyle}|${viewMode}|${detailMode}|${videoDurationSec}|${playbackPlan.timedEvents.length}|${playbackPlan.overview.lat.toFixed(2)}|${playbackPlan.overview.pacLon.toFixed(2)}`;

    if (playPreloadedKeyRef.current !== planKey) {
      const abort: VideoAbortHandle = { cancelled: false };
      playPrepAbortRef.current = abort;
      setPlayPrepProgress(0);
      const isTouchMobile =
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      try {
        if (viewMode === "globe" && globeStoreRef.current) {
          const capZ = await globeStoreRef.current.preloadForPlan(
            mapStyle,
            playbackPlan,
            abort,
            pct => setPlayPrepProgress(pct),
            isTouchMobile,
          );
          if (abort.cancelled) return;
          globePreloadedCapZRef.current = capZ;
          setGlobeTick(t => t + 1);
        } else {
          await prewarmLeafletTilesForPlan(
            mapStyle,
            playbackPlan,
            abort,
            pct => setPlayPrepProgress(pct),
            isTouchMobile,
          );
          if (abort.cancelled) return;
          const m = mapRef.current;
          const first = playbackPlan.samples[0];
          if (m && first) {
            m.setView([first.lat, first.pacLon], first.zoom, { animate: false });
            await new Promise(r => window.setTimeout(r, 120));
          }
        }
        if (abort.cancelled) return;
        playPreloadedKeyRef.current = planKey;
      } catch {
        // Proceed with playback even if some tiles failed to prewarm
      } finally {
        if (playPrepAbortRef.current === abort) playPrepAbortRef.current = null;
        setPlayPrepProgress(null);
      }
    }

    if (startFromZero) {
      setPlayMs(0);
    }
    setPlaying(true);
  };

  const handleStartVideo = async (sec: number) => {
    const map = mapRef.current;
    const targetStory = generated ?? story;
    if (!map || !targetStory.events.length) return;
    if (!appliedEdits) setAppliedEdits(edits);

    const abort: VideoAbortHandle = { cancelled: false };
    videoAbortRef.current = abort;
    setVideoState({ phase: "prep", progress: 0 });

    const isTouchMobile =
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const labelTag = [country || (isKo ? "전세계" : "World"), selectedMonth || year.replaceAll(",", "-") || ""].filter(Boolean).join("-");

    try {
      await exportRouteVideo({
        map,
        mapStyle,
        story: targetStory,
        home: edits.home,
        durationSec: sec,
        lang,
        isTouchMobile,
        labelTag: labelTag || "all",
        showStatsHud: SHOW_DETAILED_STATS_HUD,
        dotScale,
        lineScale,
        fontScale,
        fontPreset,
        viewMode,
        detailMode,
        abort,
        onPhase: setVideoState,
      });
    } catch {
      if (!abort.cancelled) {
        alert(L("경로 영상 저장 중 오류가 발생했습니다.", "Failed to export route video."));
      }
    } finally {
      if (videoAbortRef.current === abort) videoAbortRef.current = null;
      setVideoState(null);
    }
  };

  const handleCancelVideo = () => {
    if (videoAbortRef.current) {
      videoAbortRef.current.cancelled = true;
      videoAbortRef.current.stop?.();
      videoAbortRef.current = null;
    }
    setVideoState(null);
  };

  const handleToggleTransition = (tKey: string, nextVal: "stay" | "home", isDefaultReturn: boolean) => {
    setEdits(prev => {
      const next = { ...prev.transitionOverrides };
      const defaultVal = isDefaultReturn ? "home" : "stay";
      if (nextVal === defaultVal) delete next[tKey];
      else next[tKey] = nextVal;
      return { ...prev, transitionOverrides: next };
    });
  };

  const handleHideStop = (subIds: string[]) => {
    if (!subIds.length) return;
    setEdits(prev => {
      const next = new Set(prev.hiddenSubIds ?? []);
      for (const id of subIds) next.add(id);
      return { ...prev, hiddenSubIds: [...next] };
    });
  };

  const handleRestoreStop = (subIds: string[]) => {
    if (!subIds.length) return;
    const target = new Set(subIds);
    setEdits(prev => ({
      ...prev,
      hiddenSubIds: (prev.hiddenSubIds ?? []).filter(id => !target.has(id)),
    }));
  };

  const handleRestoreAllHidden = () => {
    setEdits(prev => ({ ...prev, hiddenSubIds: [] }));
  };

  const handleFocusNode = (node: StoryNode) => {
    setSelectedNodeId(node.id);
    setSelectedEventId(null);
    if (viewMode === "globe" && !node.stop?.isHomeRegion) {
      const canvas = globeCanvasRef.current;
      const w = canvas?.clientWidth || 360;
      const h = canvas?.clientHeight || 640;
      const targetZoom = node.stop?.isOverseas ? 3.8 : 6.0;
      globeCamRef.current = {
        lat: node.lat,
        lon: normalizeLon(node.lon),
        camD: Math.min(globeCamRef.current.camD, zoomToGlobeDistance(targetZoom, node.lat, w, h)),
      };
      setGlobeTick(t => t + 1);
    } else {
      const m = mapRef.current;
      if (m && !node.stop?.isHomeRegion) {
        m.setView([node.lat, toPacificLon(node.lon)], Math.max(m.getZoom(), node.stop?.isOverseas ? 4 : 7), { animate: true });
      }
    }
    if (window.innerWidth < 1000) setMobilePane("map");
  };

  const handleStepMonth = (dir: -1 | 1) => {
    const opts = fullStory.monthOptions;
    if (!opts.length) return;
    if (!selectedMonth) {
      setSelectedMonth(dir === -1 ? opts[opts.length - 1][0] : opts[0][0]);
      return;
    }
    const idx = opts.findIndex(([m]) => m === selectedMonth);
    if (idx < 0) {
      setSelectedMonth("");
      return;
    }
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= opts.length) setSelectedMonth("");
    else setSelectedMonth(opts[nextIdx][0]);
  };

  const handleStartPick = (target: PickTarget) => {
    setPickTarget(target);
    if (window.innerWidth < 1000) setMobilePane("map");
  };

  const handleConfirmInsert = () => {
    if (!insertDraft) return;
    if (insertDraft.stopKind === "home" && edits.home) {
      const stop: CustomStop = {
        id: `cs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        afterStopId: insertDraft.afterStopId,
        kind: "home",
        label: insertDraft.label.trim() || edits.home.label,
        lat: edits.home.lat,
        lon: edits.home.lon,
      };
      setEdits(prev => ({ ...prev, customStops: [...prev.customStops, stop] }));
      setInsertDraft(null);
      return;
    }
    handleStartPick({
      kind: "new-stop",
      afterStopId: insertDraft.afterStopId,
      stopKind: insertDraft.stopKind,
      label: insertDraft.label,
    });
  };

  if (!isFullExport || !checklists || checklists.length === 0) {
    return (
      <div className="routes-empty-state">
        <div className="routes-empty-card">
          <RouteIcon size={34} aria-hidden="true" />
          <h2>{L("체크리스트 이동 경로를 보려면 전체 기록이 필요합니다", "Full export required for travel routes")}</h2>
          <p>
            {L(
              "이전에 올려둔 기록이나 요약 CSV에는 체크리스트별 이동 이력이 없습니다. MyEBirdData.csv 또는 ZIP 파일을 다시 올려 주세요.",
              "Previously saved data or summary CSV files do not include per-checklist visits. Please re-upload MyEBirdData.csv or its ZIP archive.",
            )}
          </p>
          {onUploadFile && (
            <>
              <input
                hidden
                ref={filePickerRef}
                type="file"
                accept=".csv,.zip,text/csv,application/zip,application/x-zip-compressed"
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) onUploadFile(file);
                }}
              />
              <button type="button" className="primary" onClick={() => filePickerRef.current?.click()}>
                <Upload size={16} />
                {L("MyEBirdData.csv / ZIP 올리기", "Upload MyEBirdData.csv / ZIP")}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const pickLabel = pickTarget
    ? pickTarget.kind === "home"
      ? L("집 위치", "Home location")
      : pickTarget.kind === "new-stop"
        ? pickTarget.label || L("추가할 지점", "New stop")
        : pickTarget.label || L("수정할 지점", "Stop location")
    : "";

  const effectiveStartFromHome = edits.startFromHome ?? true;
  const missingSpeciesKeys =
    checklists.length > 0 && !checklists.some(c => Array.isArray(c.speciesKeys) && c.speciesKeys.length > 0);
  const eventCountForVideo = (generated ?? story).events.length;
  const krHudRegions = hudStats.koreaRegions.slice(0, 10);
  const extraKrRegions = Math.max(0, hudStats.koreaRegions.length - krHudRegions.length);

  return (
    <div
      ref={panelRef}
      className="routes-panel"
      data-fullscreen={fullscreen || undefined}
      data-mobile-pane={mobilePane}
      data-picking={pickTarget ? "true" : undefined}
      data-phone-frame={phoneFrame ? "true" : "false"}
      data-dark-sat={MAP_STYLES[mapStyle].isDark ? "true" : undefined}
    >
      {onUploadFile && (
        <input
          hidden
          ref={filePickerRef}
          type="file"
          accept=".csv,.zip,text/csv,application/zip,application/x-zip-compressed"
          onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onUploadFile(file);
          }}
        />
      )}
      <div className="routes-mobile-switch" role="tablist" aria-label={L("경로 보기 전환", "Routes view")}>
        <button type="button" role="tab" aria-selected={mobilePane === "list"} onClick={() => setMobilePane("list")}>
          {L(`편집 목록 (${story.stops.length})`, `Editor (${story.stops.length})`)}
        </button>
        <button type="button" role="tab" aria-selected={mobilePane === "map"} onClick={() => setMobilePane("map")}>
          <MapIcon size={14} />
          {L("9:16 지도", "9:16 Map")}
        </button>
      </div>

      <div className="routes-split">
        {/* Left pane: Editor */}
        <aside className="routes-editor" aria-label={L("경로 편집", "Route editor")}>
          <div className="routes-setup-box">
            <div className="routes-home-row">
              <div className="routes-home-info">
                <Home size={15} aria-hidden="true" />
                <span className="routes-home-label">{L("집", "Home")}:</span>
                <strong title={edits.home?.label}>{edits.home ? edits.home.label : L("미설정", "Not set")}</strong>
              </div>
              <div className="routes-home-actions">
                <button
                  type="button"
                  className={pickTarget?.kind === "home" ? "routes-mini-btn is-active" : "routes-mini-btn"}
                  onClick={() => handleStartPick({ kind: "home" })}
                >
                  <Crosshair size={13} />
                  {L("지도에서 찍기", "Pick")}
                </button>
                <button
                  type="button"
                  className="routes-mini-btn"
                  aria-expanded={showHomeMenu}
                  onClick={() => setShowHomeMenu(v => !v)}
                >
                  {L("기록에서 선택", "From list")}
                </button>
                {edits.home && (
                  <button
                    type="button"
                    className="routes-mini-btn plain"
                    aria-label={L("집 위치 초기화", "Clear home")}
                    onClick={() => setEdits(prev => ({ ...prev, home: null }))}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            {showHomeMenu && (
              <div className="routes-home-menu">
                {krHomeCandidates.length === 0 ? (
                  <p>{L("위치 정보가 있는 체크리스트가 없습니다.", "No geolocated checklists found.")}</p>
                ) : (
                  krHomeCandidates.slice(0, 60).map(c => (
                    <button
                      key={c.subId}
                      type="button"
                      onClick={() => {
                        const reg = resolveRegionForChecklist(
                          { sp: c.sp, cc: c.cc, county: c.county, loc: c.loc, lat: c.lat!, lon: c.lon! },
                          lang,
                          "summary",
                        );
                        setEdits(prev => ({
                          ...prev,
                          home: { label: c.loc, lat: c.lat!, lon: c.lon!, regionKey: reg.regionKey },
                        }));
                        setShowHomeMenu(false);
                      }}
                    >
                      <span className="truncate">{c.loc}</span>
                      <small>{c.date}</small>
                    </button>
                  ))
                )}
              </div>
            )}

            <div className="routes-start-flags">
              <label className="routes-flag-check">
                <input
                  type="checkbox"
                  checked={effectiveStartFromHome}
                  onChange={e => setEdits(prev => ({ ...prev, startFromHome: e.target.checked }))}
                />
                <span>{L("첫 기록 집에서 출발", "Start from home")}</span>
              </label>
              <div className="routes-start-toggles">
                <div className="routes-view-toggle" role="group" aria-label={L("경로 상세도", "Route detail mode")}>
                  <button
                    type="button"
                    aria-pressed={detailMode === "detailed"}
                    onClick={() => setDetailMode("detailed")}
                  >
                    {L("상세", "Detailed")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={detailMode === "summary"}
                    onClick={() => setDetailMode("summary")}
                  >
                    {L("요약", "Summary")}
                  </button>
                </div>
                <div className="routes-view-toggle" role="group" aria-label={L("지도 표시 방식", "Map view mode")}>
                  <button
                    type="button"
                    aria-pressed={viewMode === "2d"}
                    onClick={() => setViewMode("2d")}
                  >
                    <MapIcon size={11} aria-hidden="true" />
                    {L("2D 지도", "2D")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === "globe"}
                    onClick={() => setViewMode("globe")}
                  >
                    <Globe size={11} aria-hidden="true" />
                    {L("3D 지구본", "3D Globe")}
                  </button>
                </div>
              </div>
            </div>
            <div className="routes-style-sliders" role="group" aria-label={L("점 크기, 선 두께 및 글자 크기", "Dot size, line width and font size")}>
              <div className="routes-slider-field">
                <div className="routes-slider-head">
                  <label htmlFor="routes-dot-scale">{L("점 크기", "Dot size")}</label>
                  <button
                    type="button"
                    className={Math.abs(dotScale - 1) > 0.001 ? "routes-slider-val is-modified" : "routes-slider-val"}
                    title={L("100%로 초기화", "Reset to 100%")}
                    onClick={() => setDotScale(1)}
                  >
                    {Math.round(dotScale * 100)}%
                    {Math.abs(dotScale - 1) > 0.001 && <RotateCcw size={10} aria-hidden="true" />}
                  </button>
                </div>
                <input
                  id="routes-dot-scale"
                  type="range"
                  min={0.4}
                  max={2.2}
                  step={0.1}
                  value={dotScale}
                  onChange={e => setDotScale(Number(e.target.value))}
                />
              </div>
              <div className="routes-slider-field">
                <div className="routes-slider-head">
                  <label htmlFor="routes-line-scale">{L("선 두께", "Line width")}</label>
                  <button
                    type="button"
                    className={Math.abs(lineScale - 1) > 0.001 ? "routes-slider-val is-modified" : "routes-slider-val"}
                    title={L("100%로 초기화", "Reset to 100%")}
                    onClick={() => setLineScale(1)}
                  >
                    {Math.round(lineScale * 100)}%
                    {Math.abs(lineScale - 1) > 0.001 && <RotateCcw size={10} aria-hidden="true" />}
                  </button>
                </div>
                <input
                  id="routes-line-scale"
                  type="range"
                  min={0.4}
                  max={2.5}
                  step={0.1}
                  value={lineScale}
                  onChange={e => setLineScale(Number(e.target.value))}
                />
              </div>
              <div className="routes-slider-field">
                <div className="routes-slider-head">
                  <label htmlFor="routes-font-scale">{L("글자 크기", "Font size")}</label>
                  <button
                    type="button"
                    className={Math.abs(fontScale - 1) > 0.001 ? "routes-slider-val is-modified" : "routes-slider-val"}
                    title={L("100%로 초기화", "Reset to 100%")}
                    onClick={() => setFontScale(1)}
                  >
                    {Math.round(fontScale * 100)}%
                    {Math.abs(fontScale - 1) > 0.001 && <RotateCcw size={10} aria-hidden="true" />}
                  </button>
                </div>
                <input
                  id="routes-font-scale"
                  type="range"
                  min={1}
                  max={2}
                  step={0.1}
                  value={fontScale}
                  onChange={e => setFontScale(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="routes-font-row" role="group" aria-label={L("영상 글꼴 선택", "Video font preset")}>
              <span className="routes-font-label">{L("글꼴", "Font")}</span>
              <div className="routes-font-pills">
                {(Object.entries(ROUTE_FONT_PRESETS) as [RouteFontPresetId, (typeof ROUTE_FONT_PRESETS)[RouteFontPresetId]][]).map(
                  ([id, spec]) => (
                    <button
                      key={id}
                      type="button"
                      className={fontPreset === id ? "routes-font-pill is-active" : "routes-font-pill"}
                      style={{ fontFamily: spec.displayFont }}
                      aria-pressed={fontPreset === id}
                      onClick={() => setFontPreset(id)}
                    >
                      {isKo ? spec.labelKo : spec.labelEn}
                    </button>
                  ),
                )}
              </div>
            </div>
            {missingSpeciesKeys && (
              <div className="routes-reupload-note" role="note">
                <span>
                  {L(
                    "종 수 집계를 위해 eBird ZIP/CSV 파일을 한 번 다시 올려 주세요.",
                    "Please re-upload your eBird ZIP/CSV once to enable species counting.",
                  )}
                </span>
                {onUploadFile && (
                  <button
                    type="button"
                    className="routes-mini-btn"
                    onClick={() => filePickerRef.current?.click()}
                  >
                    <Upload size={11} />
                    {L("다시 올리기", "Re-upload")}
                  </button>
                )}
              </div>
            )}
          </div>

          {fullStory.monthOptions.length > 0 && (
            <div className="routes-month-bar" role="group" aria-label={L("월별 보기", "Filter by month")}>
              <button type="button" className="routes-mini-btn" aria-label={L("이전 월", "Prev month")} onClick={() => handleStepMonth(-1)}>
                <ChevronLeft size={14} />
              </button>
              <select aria-label={L("월 선택", "Select month")} value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}>
                <option value="">
                  {isKo ? `전체 기간 (${filteredChecklists.length}건)` : `All months (${filteredChecklists.length})`}
                </option>
                {fullStory.monthOptions.map(([m, cnt]) => {
                  const [y, mo] = m.split("-");
                  return (
                    <option key={m} value={m}>
                      {isKo ? `${y}년 ${Number(mo)}월 (${cnt}건)` : `${m} (${cnt})`}
                    </option>
                  );
                })}
              </select>
              <button type="button" className="routes-mini-btn" aria-label={L("다음 월", "Next month")} onClick={() => handleStepMonth(1)}>
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          <div className="routes-action-bar">
            <button type="button" className="primary routes-generate-btn" onClick={handleGenerate}>
              <RouteIcon size={15} />
              {!appliedEdits ? L("생성", "Generate") : isDirty ? L("다시 생성", "Regenerate") : L("생성됨", "Generated")}
            </button>

            {videoState ? (
              <button type="button" className="routes-mini-btn danger-ghost" onClick={handleCancelVideo}>
                <Square size={12} />
                {videoState.phase === "prep"
                  ? isKo ? `지도 ${videoState.progress}%` : `Map ${videoState.progress}%`
                  : isKo ? `녹화 ${videoState.progress}%` : `Rec ${videoState.progress}%`}
              </button>
            ) : (
              <button
                type="button"
                className="routes-mini-btn routes-video-btn"
                disabled={eventCountForVideo === 0}
                onClick={() => setVideoModalOpen(true)}
              >
                <Film size={13} />
                {L("영상 만들기", "Make Video")}
              </button>
            )}

            <span
              className="routes-autosave-badge"
              title={L("편집 내용은 이 브라우저에 자동 저장됩니다.", "Saved automatically in this browser.")}
            >
              <Check size={11} />
              {L("저장됨", "Saved")}
            </span>

            <button
              type="button"
              className="routes-mini-btn plain"
              title={L("편집 내용 초기화", "Reset edits")}
              onClick={() => {
                setEdits(defaultRouteEdits());
                setAppliedEdits(null);
                setInsertDraft(null);
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>

          {isDirty && (
            <p className="routes-dirty-note">
              {L("편집 내용이 바뀌었습니다. '다시 생성'을 눌러 9:16 지도에 반영하세요.", "Changes made. Click Regenerate to update the map.")}
            </p>
          )}

          {edits.hiddenSubIds.length > 0 && (
            <div className="routes-hidden-bar" role="status">
              <span>
                {isKo
                  ? `숨긴 기록 ${edits.hiddenSubIds.length}건`
                  : `${edits.hiddenSubIds.length} hidden`}
              </span>
              <button type="button" className="routes-mini-btn" onClick={handleRestoreAllHidden}>
                <Eye size={12} />
                {L("모두 복원", "Restore all")}
              </button>
            </div>
          )}

          {/* Visit list */}
          <div className="routes-list">
            {story.nodes.map((node, idx) => {
              const nextNode = story.nodes[idx + 1];
              const stop = node.stop;
              const isHiddenNode = node.kind === "hidden";
              const isVisitNode = node.kind === "visit";
              const isInsertOpen = Boolean(isVisitNode && stop && insertDraft?.afterStopId === stop.id);

              return (
                <div className="routes-entry" key={node.id}>
                  <div
                    ref={el => {
                      if (el) nodeElMapRef.current.set(node.id, el);
                      else nodeElMapRef.current.delete(node.id);
                    }}
                    className={`routes-item is-${node.kind}${stop?.isHomeRegion && !isHiddenNode ? " is-seoul" : ""}${stop?.isOverseas && !isHiddenNode ? " is-overseas" : ""}${selectedNodeId === node.id ? " is-selected" : ""}`}
                    onClick={() => {
                      if (!isHiddenNode) handleFocusNode(node);
                    }}
                  >
                    <span
                      className="routes-item-icon"
                      style={!isHiddenNode && node.color ? { borderColor: node.color, color: node.color } : undefined}
                      aria-hidden="true"
                    >
                      {isHiddenNode ? (
                        <EyeOff size={12} />
                      ) : node.kind === "home-start" || node.kind === "home-return" || node.kind === "home-end" ? (
                        <Home size={13} />
                      ) : node.kind === "custom" ? (
                        node.customStop?.kind === "stay" ? <BedDouble size={13} /> : <MapPin size={13} />
                      ) : (
                        <span className="routes-dot-glyph" style={{ background: stop?.isHomeRegion ? "#94a3b8" : node.color }} />
                      )}
                    </span>

                    <div className="routes-item-body">
                      <div className="routes-item-title">
                        <strong>
                          {node.kind === "home-start"
                            ? L(`${node.label} 출발`, `Depart ${node.label}`)
                            : node.kind === "home-return"
                              ? L(`${node.label} 귀가·재출발`, `Return to ${node.label}`)
                              : node.kind === "home-end"
                                ? L(`${node.label} 복귀`, `Return ${node.label}`)
                                : node.label}
                        </strong>
                        {isHiddenNode && <span className="routes-kind-pill is-muted">{L("숨김", "Hidden")}</span>}
                        {!isHiddenNode && stop?.isHomeRegion && <span className="routes-kind-pill is-muted">{L("통계만", "Stats")}</span>}
                        {!isHiddenNode && stop?.isOverseas && <span className="routes-iata-pill">{stop.cc}</span>}
                        {node.kind === "custom" && node.customStop && (
                          <span className="routes-kind-pill">
                            {node.customStop.kind === "stay" ? L("숙소", "Stay") : node.customStop.kind === "home" ? L("집", "Home") : L("경유", "Stop")}
                          </span>
                        )}
                      </div>

                      {stop && (
                        <div className="routes-item-meta">
                          <span>{formatDateRange(stop.startDate, stop.endDate)}</span>
                          {stop.isOverseas ? (
                            <strong>
                              {isKo ? `${stop.stayDays}일 · ${stop.speciesCount}종` : `${stop.stayDays}d · ${stop.speciesCount} species`}
                            </strong>
                          ) : (
                            <span>
                              {isKo
                                ? `체크리스트 ${stop.checklistCount}건`
                                : `${stop.checklistCount} ${stop.checklistCount === 1 ? "checklist" : "checklists"}`}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="routes-item-actions" onClick={e => e.stopPropagation()}>
                      {isHiddenNode && stop && (
                        <button
                          type="button"
                          className="routes-mini-btn routes-restore-btn"
                          onClick={() => handleRestoreStop(stop.subIds)}
                        >
                          <Eye size={12} />
                          {L("복원", "Restore")}
                        </button>
                      )}
                      {node.kind === "home-return" && node.transitionKey && (
                        <button
                          type="button"
                          className="routes-mini-btn"
                          onClick={() => handleToggleTransition(node.transitionKey!, "stay", Boolean(node.isDefaultReturn))}
                        >
                          <BedDouble size={12} />
                          {L("연박·연계", "Link")}
                        </button>
                      )}
                      {isVisitNode && node.transitionKey && (
                        <button
                          type="button"
                          className="routes-mini-btn"
                          onClick={() => handleToggleTransition(node.transitionKey!, "home", Boolean(node.isDefaultReturn))}
                        >
                          <Home size={12} />
                          {L("집 귀가", "Home")}
                        </button>
                      )}
                      {isVisitNode && stop && (
                        <button
                          type="button"
                          className="routes-mini-btn plain"
                          title={L("경로에서 숨기기", "Hide from route")}
                          aria-label={L("경로에서 숨기기", "Hide from route")}
                          onClick={() => handleHideStop(stop.subIds)}
                        >
                          <EyeOff size={12} />
                        </button>
                      )}
                      {node.kind === "custom" && node.customStop && (
                        <>
                          <button
                            type="button"
                            className="routes-mini-btn plain"
                            title={L("위치 수정", "Move pin")}
                            onClick={() => handleStartPick({ kind: "edit-stop", stopId: node.customStop!.id, label: node.label })}
                          >
                            <Crosshair size={12} />
                          </button>
                          <button
                            type="button"
                            className="routes-mini-btn plain"
                            title={L("삭제", "Delete")}
                            onClick={() =>
                              setEdits(prev => ({
                                ...prev,
                                customStops: prev.customStops.filter(s => s.id !== node.customStop!.id),
                              }))
                            }
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {nextNode && !isHiddenNode && (
                    <div className="routes-connector" style={{ borderLeftColor: node.color || "#cbd5e1" }}>
                      {isVisitNode && stop && (
                        <button
                          type="button"
                          className="routes-add-chip"
                          onClick={() =>
                            setInsertDraft(isInsertOpen ? null : { afterStopId: stop.id, stopKind: "stay", label: "" })
                          }
                        >
                          <Plus size={12} />
                          {L("숙소/경유지 추가", "Add stop")}
                        </button>
                      )}
                    </div>
                  )}

                  {isInsertOpen && insertDraft && (
                    <div className="routes-insert-card">
                      <div className="routes-insert-kinds">
                        {(
                          [
                            ["stay", L("숙소", "Stay")],
                            ["waypoint", L("경유지", "Stop")],
                            ["home", L("집", "Home")],
                          ] as [CustomStopKind, string][]
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            className={insertDraft.stopKind === k ? "is-active" : undefined}
                            onClick={() => setInsertDraft(d => (d ? { ...d, stopKind: k } : d))}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        placeholder={insertDraft.stopKind === "stay" ? L("숙소 이름", "Stay name") : L("지점 이름", "Stop name")}
                        value={insertDraft.label}
                        onChange={e => setInsertDraft(d => (d ? { ...d, label: e.target.value } : d))}
                      />
                      <div className="routes-insert-actions">
                        <button type="button" className="primary" onClick={handleConfirmInsert}>
                          <Crosshair size={13} />
                          {insertDraft.stopKind === "home" && edits.home
                            ? L("집 경유 추가", "Add home")
                            : L("지도에서 위치 찍기", "Pick on map")}
                        </button>
                        <button type="button" onClick={() => setInsertDraft(null)}>
                          {L("취소", "Cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right pane: 9:16 Smartphone Preview + Map */}
        <div className="routes-map-pane">
          <div className="routes-stage-wrap">
            <div
              className={phoneFrame ? "routes-phone-frame" : "routes-phone-frame is-full"}
              style={
                {
                  "--routes-font-scale": String(fontScale),
                  "--routes-hud-font": ROUTE_FONT_PRESETS[fontPreset].bodyFont,
                  "--routes-hud-display-font": ROUTE_FONT_PRESETS[fontPreset].displayFont,
                } as CSSProperties
              }
            >
              <div
                ref={mapHostRef}
                className="routes-map-canvas"
                style={
                  viewMode === "globe" && globeFinaleMapBlend <= 0.001
                    ? { visibility: "hidden", pointerEvents: "none" }
                    : undefined
                }
              />

              {viewMode === "globe" && (
                <canvas
                  ref={globeCanvasRef}
                  className="routes-globe-canvas"
                  style={
                    globeFinaleMapBlend > 0.001
                      ? {
                          opacity: Math.max(0, 1 - globeFinaleMapBlend),
                          pointerEvents: globeFinaleMapBlend > 0.5 ? "none" : undefined,
                        }
                      : undefined
                  }
                  aria-label={L("3차원 지구본 경로", "3D Globe routes")}
                  onPointerDown={e => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    globeDragRef.current = {
                      pointerId: e.pointerId,
                      x: e.clientX,
                      y: e.clientY,
                      startX: e.clientX,
                      startY: e.clientY,
                      moved: false,
                    };
                  }}
                  onPointerMove={e => {
                    const drag = globeDragRef.current;
                    if (!drag || drag.pointerId !== e.pointerId) return;
                    const dx = e.clientX - drag.x;
                    const dy = e.clientY - drag.y;
                    drag.x = e.clientX;
                    drag.y = e.clientY;
                    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) {
                      drag.moved = true;
                    }
                    if (playMs !== null || !drag.moved) return;
                    const cur = globeCamRef.current;
                    const degPerPx = Math.max(0.015, Math.min(0.42, (cur.camD - 1) * 0.22 + 0.015));
                    cur.lon = normalizeLon(cur.lon - dx * degPerPx);
                    cur.lat = Math.max(-85, Math.min(85, cur.lat + dy * degPerPx));
                    setGlobeTick(t => t + 1);
                  }}
                  onPointerUp={e => {
                    const drag = globeDragRef.current;
                    if (!drag || drag.pointerId !== e.pointerId) return;
                    globeDragRef.current = null;
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    if (!drag.moved) {
                      const basis = globeLastBasisRef.current;
                      if (pickTargetRef.current && basis) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const dpr = e.currentTarget.width / Math.max(1, rect.width);
                        const sx = (e.clientX - rect.left) * dpr;
                        const sy = (e.clientY - rect.top) * dpr;
                        const hit = unprojectGlobeScreen(sx, sy, e.currentTarget.width, e.currentTarget.height, basis);
                        if (hit) handleMapClickForPick(hit.lat, hit.lon);
                      } else {
                        setSelectedEventId(null);
                        setSelectedNodeId(null);
                      }
                    }
                  }}
                  onPointerCancel={e => {
                    const drag = globeDragRef.current;
                    if (!drag || drag.pointerId !== e.pointerId) return;
                    globeDragRef.current = null;
                  }}
                />
              )}

              {/* Soft polar top/bottom fade to prevent harsh ±85° clipping */}
              {showPolarFade && (
                <>
                  <div
                    className="routes-polar-fade is-top"
                    aria-hidden="true"
                    style={viewMode === "globe" ? { opacity: globeFinaleMapBlend } : undefined}
                  />
                  <div
                    className="routes-polar-fade is-bottom"
                    aria-hidden="true"
                    style={viewMode === "globe" ? { opacity: globeFinaleMapBlend } : undefined}
                  />
                </>
              )}

              {/* Combined Reels-safe top eyebrow + HUD card (fades out into finale letterbox) */}
              <div
                className="routes-hud-top-wrap"
                style={finaleFadeU > 0 ? { opacity: 1 - finaleFadeU } : undefined}
              >
                <div className="routes-hud-brand" aria-hidden="true">LiferAtlas</div>
                <div
                  className="routes-hud-bottom"
                  aria-label={L("경로 정보 및 누적 통계", "Route info and cumulative stats")}
                >
                  <div className="routes-hud-bottom-left">
                    <strong>
                      {activeEvent?.date ? activeEvent.date.replaceAll("-", ".") : L("탐조 경로", "Birding Routes")}
                    </strong>
                    {activeDisplayStop ? (
                      <span>
                        {activeDisplayStop.isOverseas && activeDisplayStop.label !== activeDisplayStop.countryLabel
                          ? `${activeDisplayStop.countryLabel} · ${activeDisplayStop.label}`
                          : activeDisplayStop.label}
                      </span>
                    ) : !generated ? (
                      <span>{L("좌측에서 '생성'을 눌러 주세요", "Click Generate on the left")}</span>
                    ) : null}
                    {activeDisplayStop && (() => {
                      const cc = activeDisplayStop.cc || (activeDisplayStop.isKorea ? "KR" : "");
                      const cInfo = cc ? hudStats.countryStats?.[cc] : undefined;
                      const cPrefix = activeDisplayStop.countryLabel || (isKo ? "한국" : "South Korea");
                      const cSp = cInfo?.species ?? (activeDisplayStop.isOverseas ? (activeEvent?.overseasTripSpecies ?? activeDisplayStop.speciesCount) : 0);
                      const cChk = cInfo?.checklists ?? (activeDisplayStop.isOverseas ? (activeEvent?.overseasTripChecklists ?? activeDisplayStop.checklistCount) : 0);
                      if (cSp <= 0 && cChk <= 0) return null;
                      return (
                        <small>
                          {isKo
                            ? `${cPrefix} ${cSp.toLocaleString()}종 · 체크리스트 ${cChk.toLocaleString()}개`
                            : `${cPrefix} ${cSp.toLocaleString()} species · ${cChk.toLocaleString()} ${cChk === 1 ? "checklist" : "checklists"}`}
                        </small>
                      );
                    })()}
                  </div>

                  <div className="routes-hud-bottom-right">
                    <strong>
                      {isKo ? `${hudStats.totalSpecies.toLocaleString()}종` : `${hudStats.totalSpecies.toLocaleString()} species`}
                    </strong>
                    <span>
                      {isKo
                        ? `체크리스트 ${hudStats.totalChecklists.toLocaleString()}개`
                        : `${hudStats.totalChecklists.toLocaleString()} ${hudStats.totalChecklists === 1 ? "checklist" : "checklists"}`}
                    </span>
                    <em>{Math.round(liveDistanceKm).toLocaleString("en-US")} km</em>
                  </div>
                </div>
              </div>

              {/* Optional preview-only Instagram Reels safe-zone guide (1080x1920: top 220px / bottom 450px / right icons) */}
              {reelsGuide && (
                <div className="routes-reels-guide" aria-hidden="true">
                  <div className="routes-reels-guide-top">
                    <span>{L("DEAD ZONE 220px (상단 UI)", "DEAD ZONE 220px")}</span>
                  </div>
                  <div className="routes-reels-guide-left" />
                  <div className="routes-reels-guide-right-top" />
                  <div className="routes-reels-guide-right">
                    <span>{L("아이콘", "Icons")}</span>
                  </div>
                  <div className="routes-reels-guide-bottom">
                    <span>{L("DEAD ZONE 450px (프로필 · 캡션)", "DEAD ZONE 450px")}</span>
                  </div>
                </div>
              )}

              {/* Finale letterbox poster overlays */}
              {finaleFadeU > 0.01 && (
                <>
                  <div className="routes-finale-top" style={{ opacity: finaleFadeU }}>
                    <strong>{finaleTitle}</strong>
                  </div>
                  <div className="routes-finale-bottom" style={{ opacity: finaleFadeU }}>
                    <span>
                      {isKo
                        ? `${hudStats.totalSpecies.toLocaleString()}종 · 체크리스트 ${hudStats.totalChecklists.toLocaleString()}개 · ${Math.round(liveDistanceKm).toLocaleString("en-US")} km`
                        : `${hudStats.totalSpecies.toLocaleString()} species · ${hudStats.totalChecklists.toLocaleString()} ${hudStats.totalChecklists === 1 ? "checklist" : "checklists"} · ${Math.round(liveDistanceKm).toLocaleString("en-US")} km`}
                    </span>
                    <small>LiferAtlas</small>
                  </div>
                </>
              )}

              {/* Detailed country/region breakdown HUD (kept in code, hidden via SHOW_DETAILED_STATS_HUD) */}
              {SHOW_DETAILED_STATS_HUD && (
                <div className="routes-hud-stats" aria-label={L("누적 통계", "Cumulative stats")}>
                  <div className="routes-hud-total">
                    {isKo ? `총 ${hudStats.totalSpecies.toLocaleString()}종` : `Total ${hudStats.totalSpecies.toLocaleString()}`}
                  </div>

                  {(hudStats.koreaSpecies > 0 || hudStats.koreaRegions.length > 0) && (
                    <div className="routes-hud-group">
                      <div className="routes-hud-country is-kr">
                        {isKo ? `한국 ${hudStats.koreaSpecies.toLocaleString()}종` : `South Korea ${hudStats.koreaSpecies.toLocaleString()}`}
                      </div>
                      <ul>
                        {krHudRegions.map(r => (
                          <li key={r.regionKey}>
                            <span>{r.label}</span>
                            <em>{isKo ? `${r.visits}회` : `${r.visits}×`}</em>
                          </li>
                        ))}
                        {extraKrRegions > 0 && (
                          <li className="is-more">
                            <span>{isKo ? `외 ${extraKrRegions}곳` : `+${extraKrRegions} more`}</span>
                          </li>
                        )}
                      </ul>
                    </div>
                  )}

                  {hudStats.overseasCountries.length > 0 && (
                    <div className="routes-hud-group">
                      {hudStats.overseasCountries.map(c => (
                        <div key={c.cc} className="routes-hud-country is-os">
                          <span>{c.label}</span>
                          <em>{isKo ? `${c.visits}회 ${c.species}종` : `${c.visits}× ${c.species}`}</em>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {pickTarget && (
                <div className="routes-pick-banner" role="status">
                  <Crosshair size={14} />
                  <span>{isKo ? `지도에서 [${pickLabel}] 클릭` : `Click [${pickLabel}]`}</span>
                  <button type="button" onClick={() => { setPickTarget(null); setMobilePane("list"); }}>
                    {L("취소", "Cancel")}
                  </button>
                </div>
              )}

              {/* Preview playback bar */}
              {generated && playbackPlan && (
                <div className="routes-player-bar">
                  <button
                    type="button"
                    className="routes-play-btn"
                    aria-label={
                      playPrepProgress !== null
                        ? L("지도 로딩 취소", "Cancel map preloading")
                        : playing
                          ? L("일시정지", "Pause")
                          : L("재생", "Play")
                    }
                    title={
                      playPrepProgress !== null
                        ? isKo ? `지도 불러오는 중 ${playPrepProgress}%` : `Loading map ${playPrepProgress}%`
                        : undefined
                    }
                    onClick={() => void handleTogglePlay()}
                  >
                    {playPrepProgress !== null ? (
                      <span style={{ fontSize: "9px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {playPrepProgress}%
                      </span>
                    ) : playing ? (
                      <Pause size={14} />
                    ) : (
                      <Play size={14} />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label={L("경로 재생 위치", "Route playback position")}
                    min={0}
                    max={playbackPlan.totalMs}
                    step={30}
                    value={playMs === null ? playbackPlan.totalMs : Math.min(playbackPlan.totalMs, Math.round(playMs))}
                    onChange={e => {
                      setPlaying(false);
                      setPlayMs(Number(e.target.value));
                    }}
                  />
                  <button
                    type="button"
                    className={playMs === null ? "routes-mini-btn is-active" : "routes-mini-btn"}
                    onClick={() => {
                      setPlaying(false);
                      setPlayMs(null);
                      window.setTimeout(() => fitView(), 20);
                    }}
                  >
                    {L("전체", "All")}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="routes-map-controls">
            <button
              type="button"
              className="tab-icon-btn"
              title={L("지도 스타일", "Map style")}
              aria-label={L("지도 스타일", "Map style")}
              onClick={() => setStyleModalOpen(true)}
            >
              <MapIcon size={16} />
            </button>
            <button
              type="button"
              className="tab-icon-btn"
              title={viewMode === "globe" ? L("2D 지도로 보기", "Switch to 2D map") : L("3D 지구본 보기", "Switch to 3D globe")}
              aria-label={viewMode === "globe" ? L("2D 지도로 보기", "Switch to 2D map") : L("3D 지구본 보기", "Switch to 3D globe")}
              aria-pressed={viewMode === "globe"}
              onClick={() => setViewMode(v => (v === "globe" ? "2d" : "globe"))}
            >
              <Globe size={16} />
            </button>
            <button
              type="button"
              className="tab-icon-btn"
              title={phoneFrame ? L("전체 폭 채우기", "Fill width") : L("9:16 비율 보기", "9:16 frame")}
              aria-label={phoneFrame ? L("전체 폭 채우기", "Fill width") : L("9:16 비율 보기", "9:16 frame")}
              aria-pressed={phoneFrame}
              onClick={() => setPhoneFrame(v => !v)}
            >
              <Smartphone size={16} />
            </button>
            <button
              type="button"
              className="tab-icon-btn"
              title={reelsGuide ? L("릴스 가이드 숨기기", "Hide Reels guide") : L("인스타 릴스 안전 영역 가이드", "Instagram Reels safe-zone guide")}
              aria-label={reelsGuide ? L("릴스 가이드 숨기기", "Hide Reels guide") : L("인스타 릴스 안전 영역 가이드", "Instagram Reels safe-zone guide")}
              aria-pressed={reelsGuide}
              onClick={() => setReelsGuide(v => !v)}
            >
              <Frame size={16} />
            </button>
            <button
              type="button"
              className="tab-icon-btn"
              title={L("화면 맞춤", "Fit view")}
              aria-label={L("화면 맞춤", "Fit view")}
              onClick={fitView}
            >
              <Focus size={16} />
            </button>
            <button
              type="button"
              className="tab-icon-btn"
              title={fullscreen ? L("전체 화면 닫기", "Exit fullscreen") : L("전체 화면", "Fullscreen")}
              aria-label={fullscreen ? L("전체 화면 닫기", "Exit fullscreen") : L("전체 화면", "Fullscreen")}
              onClick={() => setFullscreen(v => !v)}
            >
              {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
        </div>
      </div>

      {/* Map style dialog */}
      <dialog
        ref={styleDialogRef}
        className="filter-picker-dialog"
        aria-label={L("지도 스타일 선택", "Select map style")}
        onClose={() => setStyleModalOpen(false)}
        onClick={e => {
          if (e.target === e.currentTarget) setStyleModalOpen(false);
        }}
      >
        {styleModalOpen && (
          <>
            <header className="map-family-dialog-head">
              <h2>{L("지도 스타일", "Map Style")}</h2>
              <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={() => setStyleModalOpen(false)}>
                <X size={18} />
              </button>
            </header>
            <div className="filter-picker-scroll">
              <div className="filter-picker-grid">
                {(Object.entries(MAP_STYLES) as [MapStyleId, (typeof MAP_STYLES)[MapStyleId]][]).map(([id, cfg]) => (
                  <button
                    key={id}
                    type="button"
                    className={mapStyle === id ? "filter-picker-card is-selected" : "filter-picker-card"}
                    onClick={() => {
                      setMapStyle(id);
                      setStyleModalOpen(false);
                    }}
                  >
                    <img
                      src={previewTileUrl(cfg)}
                      alt=""
                      loading="lazy"
                      style={{ width: 44, height: 44, borderRadius: 8, objectFit: "cover" }}
                    />
                    <strong className="filter-picker-label">{isKo ? cfg.labelKo : cfg.labelEn}</strong>
                    <small className="filter-picker-count">{isKo ? cfg.descKo : cfg.descEn}</small>
                  </button>
                ))}
              </div>
              <p
                className="routes-style-attr"
                dangerouslySetInnerHTML={{ __html: MAP_STYLES[mapStyle].attribution }}
              />
            </div>
          </>
        )}
      </dialog>

      <VideoDurationDialog
        open={videoModalOpen}
        title={L("경로 영상 만들기 (9:16)", "Create Route Video (9:16)")}
        speciesCount={eventCountForVideo}
        durationSec={videoDurationSec}
        itemUnitKo="구간"
        itemUnitEn="legs"
        maxSec={120}
        presets={ROUTE_DURATION_PRESETS}
        onDurationChange={setVideoDurationSec}
        onClose={() => setVideoModalOpen(false)}
        onStart={sec => void handleStartVideo(sec)}
      />
    </div>
  );
}
