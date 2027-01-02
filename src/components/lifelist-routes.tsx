import { motionHeading, drawMotionIcon, motionPaths, type MotionIcon } from "../lib/route-motion";
import { updateRouteHistory } from "../lib/route-history";
import { countUsage } from "../lib/usage";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Crosshair,
  ChevronDown,
  Eye,
  EyeOff,
  Film,
  Share2,
  Scissors,
  Focus,
  Frame,
  Move,
  Globe,
  Image as ImageIcon,
  ImageOff,
  List,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Undo2,
  Redo2,
  Route as RouteIcon,
  SlidersHorizontal,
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
import { loadNumberPref, loadPref, savePref } from "../lib/prefs";
import {
  beforeVisitKey,
  insertCustomPoint,
  type RoutePoint,
  type VisitStop,
  buildRouteStory,
  computeCumulativeHudStats,
  loadRouteEdits,
  saveRouteEdits,
  type CustomStop,
  type CustomStopKind,
  type RouteDetailMode,
  type RouteEdits,
  type RoutePhotoCue,
  type StoryNode,
} from "../lib/route-engine";
import {
  deleteRoutePhoto,
  loadAllRoutePhotos,
  prepareRoutePhoto,
  composeRoutePhotos,
  photoParts,
  saveRoutePhoto,
  type StoredRoutePhoto,
} from "../lib/route-photos";
import { resolveRegionForChecklist } from "../lib/regions-kr";
import {
  exportRouteVideo,
  prewarmLeafletTilesForPlan,
  ROUTE_ASPECT_PRESETS,
  ROUTE_DOT_BASE,
  drawRouteOverlay,
  routeHudBounds,
  routePhotoBounds,
  type HudPosition,
  ROUTE_FONT_PRESETS,
  ROUTE_LINE_BASE,
  type RouteAspectId,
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
  sampleRoutePhoto,
  easeEventProgress,
  easeInOutCubic,
  sampleCamera,
  sliceCoordsProgress,
} from "../lib/route-playback";
import type { VideoAbortHandle } from "../lib/video-export";
import { RoutePlaceSearch } from "./route-place-search";
import { RoutePhotoPicker } from "./route-photo-picker";
import { RouteShareDialog } from "./route-share-dialog";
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
  stopKind?: "search" | "airport" | "photo" | "home" | "motion";
  label: string;
  photoShow?: boolean;
  pendingPhoto?: StoredRoutePhoto | null;
  photoBusy?: boolean;
  photoRequest?: symbol;
  editingCueId?: string;
  photoError?: string;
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
  const glyph = kind === "airport" ? "✈" : kind === "stay" ? "숙" : kind === "home" ? "시" : "경";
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

function useOverlayPosition(key: string) {
  const [position, setPosition] = useState<HudPosition | undefined>(() =>
    loadPref<HudPosition | undefined>(key, undefined,
      (v): v is HudPosition => !!v && typeof v === "object" && "x" in v && "y" in v &&
        Number.isFinite(v.x) && Number.isFinite(v.y)),
  );
  useEffect(() => { savePref(key, position ?? null); }, [key, position]);
  return [position, setPosition] as const;
}

export default function LifeListRoutes({
  checklists,
  filteredChecklists,
  isFullExport,
  country,
  year,
  onUploadFile,
}: {
  checklists?: ChecklistVisit[];
  filteredChecklists: ChecklistVisit[];
  isFullExport: boolean;
  country: string;
  year: string;
  onUploadFile?: (file: File) => void;
}) {
  const { lang, isKo, L } = useLang();
  const [history, setEdits] = useReducer(updateRouteHistory, undefined, () => ({
    past: [], present: loadRouteEdits(), future: [],
  }));
  const edits = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const [appliedEdits, setAppliedEdits] = useState<RouteEdits>(() => loadRouteEdits());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [groupStartId, setGroupStartId] = useState<string | null>(null);
  const [scrollNodeId, setScrollNodeId] = useState<{ id: string; seq: number } | null>(null);
  const [pickTarget, setPickTarget] = useState<PickTarget | null>(null);
  const [insertDraft, setInsertDraft] = useState<InsertDraft | null>(null);
  const [routePhotos, setRoutePhotos] = useState<Record<string, StoredRoutePhoto>>({});
  const previousCues = useRef(edits.photoCues);
  const photoWrites = useRef(Promise.resolve());
  const [homeMenu, setHomeMenu] = useState<"actions" | "records" | null>(null);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const homeMenuRef = useRef<HTMLDivElement>(null);
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>(() => window.innerWidth < 1000 ? "map" : "list");
  const [mapStyle, setMapStyle] = useState<MapStyleId>(loadRoutesMapStyle);
  const [styleModalOpen, setStyleModalOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // Playback & Video state
  const [playMs, setPlayMs] = useState<number | null>(null); // null = full static overview
  const [playing, setPlaying] = useState(false);
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(() =>
    Math.round(loadNumberPref("routes.videoDurationSec.v2", 60, 3, 120)),
  );
  const [dotScale, setDotScale] = useState(() => loadNumberPref("routes.dotScale.v2", 1, 0.4, 2.2));
  const [lineScale, setLineScale] = useState(() => loadNumberPref("routes.lineScale.v2", 1, 0.4, 2.5));
  const [photoDurationSec, setPhotoDurationSec] = useState(() =>
    Math.round(loadNumberPref("routes.photoDurationSec", 2, 1, 5)),
  );
  const [fontScale, setFontScale] = useState(() => loadNumberPref("routes.fontScale.v2", 1, 0.7, 1.8));
  const baseDotScale = Math.max(0.3, Math.min(2.5, dotScale * ROUTE_DOT_BASE));
  const baseLineScale = Math.max(0.3, Math.min(2.5, lineScale * ROUTE_LINE_BASE));

  const [hudInset, setHudInset] = useState(() => Math.round(loadNumberPref("routes.hudInset", 16, 0, 30)));
  const [hudPosition, setHudPosition] = useOverlayPosition("routes.reelsHud");
  const [photoPosition, setPhotoPosition] = useOverlayPosition("routes.reelsPhoto");
  const [fontPreset, setFontPreset] = useState<RouteFontPresetId>(() =>
    loadPref(
      "routes.fontPreset",
      "source",
      (v): v is RouteFontPresetId => typeof v === "string" && v in ROUTE_FONT_PRESETS,
    ),
  );
  const [aspectRatio, setAspectRatio] = useState<RouteAspectId>(() =>
    loadPref(
      "routes.aspectRatio",
      "9:16",
      (v): v is RouteAspectId => typeof v === "string" && v in ROUTE_ASPECT_PRESETS,
    ),
  );
  const [viewMode, setViewMode] = useState<"2d" | "globe">(() =>
    loadPref("routes.viewMode.v2", "globe", (v): v is "2d" | "globe" => v === "2d" || v === "globe"),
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

  const previewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);
  const hideControls = useRef<number | undefined>(undefined);
  const revealControls = () => {
    if (!fullscreen) return;
    setControlsVisible(true);
    window.clearTimeout(hideControls.current);
    hideControls.current = window.setTimeout(() => setControlsVisible(false), 2500);
  };
  useEffect(() => {
    setControlsVisible(false);
    return () => window.clearTimeout(hideControls.current);
  }, [fullscreen]);
  const mapHostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const tileRef = useRef<Leaflet.TileLayer | null>(null);
  const dotLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const arcLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const styleDialogRef = useRef<HTMLDialogElement>(null);
  const filePickerRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const nodeElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const videoAbortRef = useRef<VideoAbortHandle | null>(null);
  const pickTargetRef = useRef<PickTarget | null>(null);
  pickTargetRef.current = pickTarget;

  useEffect(() => {
    saveRouteEdits(edits);
  }, [edits]);

  useEffect(() => {
    let cancelled = false;
    void loadAllRoutePhotos().then(loaded => {
      if (!cancelled) setRoutePhotos(current => ({ ...loaded, ...current }));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep removed images in memory for undo, but persist only the current cues.
  useEffect(() => {
    const ids = (cues: RouteEdits["photoCues"]) => new Set((cues ?? []).flatMap(c => c.photoId ? [c.photoId] : []));
    const prev = ids(previousCues.current);
    const active = ids(edits.photoCues);
    previousCues.current = edits.photoCues;
    for (const id of prev) {
      if (!active.has(id)) photoWrites.current = photoWrites.current.then(() => deleteRoutePhoto(id));
    }
    for (const id of active) {
      if (!prev.has(id) && routePhotos[id]) {
        photoWrites.current = photoWrites.current.then(() => saveRoutePhoto(routePhotos[id]));
      }
    }
    photoWrites.current = photoWrites.current.catch(error => console.error("Route photo storage failed", error));
    const retained = new Set(active);
    for (const snapshot of [...history.past, ...history.future]) {
      for (const cue of snapshot.photoCues ?? []) if (cue.photoId) retained.add(cue.photoId);
    }
    if (Object.keys(routePhotos).some(id => !retained.has(id))) {
      setRoutePhotos(current => Object.fromEntries(Object.entries(current).filter(([id]) => retained.has(id))));
    }
  }, [history, edits.photoCues, routePhotos]);

  useEffect(() => {
    savePref("routes.videoDurationSec.v2", videoDurationSec);
  }, [videoDurationSec]);

  useEffect(() => {
    savePref("routes.dotScale.v2", dotScale);
  }, [dotScale]);

  useEffect(() => {
    savePref("routes.lineScale.v2", lineScale);
  }, [lineScale]);

  useEffect(() => {
    savePref("routes.fontScale.v2", fontScale);
  }, [fontScale]);

  useEffect(() => {
    savePref("routes.hudInset", hudInset);
  }, [hudInset]);

  useEffect(() => {
    savePref("routes.fontPreset", fontPreset);
  }, [fontPreset]);

  useEffect(() => {
    savePref("routes.aspectRatio", aspectRatio);
  }, [aspectRatio]);

  useEffect(() => {
    savePref("routes.viewMode.v2", viewMode);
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

  const story = useMemo(
    () => buildRouteStory(filteredChecklists, edits, lang, detailMode),
    [filteredChecklists, edits, lang, detailMode],
  );

  const aspectSpec = ROUTE_ASPECT_PRESETS[aspectRatio];
  const hudBox = routeHudBounds(aspectSpec, hudInset, fontScale, hudPosition);
  const moveHud = (x: number, y: number) => {
    const next = routeHudBounds(aspectSpec, hudInset, fontScale, { x, y });
    setHudPosition({ x: next.x, y: next.y });
  };
  const hudDrag = useRef<{ pointer: number; dx: number; dy: number } | null>(null);
  const previewScale = (frameWidth || aspectSpec.logW) / aspectSpec.logW;
  const effectiveDotScale = baseDotScale * previewScale;
  const effectiveLineScale = baseLineScale * previewScale;

  const generated = useMemo(
    () => buildRouteStory(filteredChecklists, appliedEdits, lang, detailMode),
    [appliedEdits, filteredChecklists, lang, detailMode],
  );

  const isDirty = useMemo(
    () => JSON.stringify(appliedEdits) !== JSON.stringify(edits),
    [appliedEdits, edits],
  );

  // Auto-sync edits to preview when preview is visible (desktop split or mobile preview tab)
  useEffect(() => {
    if (!isDirty) return;
    if (mobilePane === "map" || window.innerWidth >= 1000) {
      setAppliedEdits(edits);
    }
  }, [edits, isDirty, mobilePane]);

  const playbackPlan = useMemo(
    () =>
      generated.events.length
        ? buildPlaybackPlan(generated, edits.home, videoDurationSec, aspectSpec.logW, aspectSpec.logH, detailMode)
        : null,
    [generated, edits.home, videoDurationSec, aspectSpec.logW, aspectSpec.logH, detailMode],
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

  // The globe only reveals Leaflet during the final dissolve. Prepare that
  // single end frame once instead of animating two independent maps.
  const inPlayback = playMs !== null;
  const leafletMs = viewMode === "globe" && inPlayback ? playbackPlan?.totalMs ?? null : playMs;
  useEffect(() => {
    if (leafletMs === null || !playbackPlan) return;
    const m = mapRef.current;
    if (!m) return;
    const cam = viewMode === "globe" ? playbackPlan.overview : sampleCamera(playbackPlan, leafletMs);
    const zoom = cam.zoom + Math.log2(previewScale);
    if (m.getZoom() === zoom && m.getCenter().equals([cam.lat, cam.pacLon])) return;
    m.setView([cam.lat, cam.pacLon], zoom, { animate: false });
  }, [leafletMs, playbackPlan, viewMode, previewScale]);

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

  const displayedKm = Math.round(liveDistanceKm);
  const photo = playbackPlan && playMs !== null
    ? sampleRoutePhoto(playbackPlan, playMs, photoDurationSec)
    : null;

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

  const photoUrl = photo ? routePhotos[photo.photoId]?.dataUrl : undefined;
  const [loadedPhoto, setLoadedPhoto] = useState<HTMLImageElement>();
  const photoImage = loadedPhoto?.src === photoUrl ? loadedPhoto : undefined;
  const photoBox = routePhotoBounds(aspectSpec, hudInset, photoImage, photoPosition);
  const movePhoto = (x: number, y: number) => {
    const next = routePhotoBounds(aspectSpec, hudInset, photoImage, { x, y });
    setPhotoPosition({ x: next.x, y: next.y });
  };
  useEffect(() => {
    if (!photoUrl) { setLoadedPhoto(undefined); return; }
    const image = new Image();
    image.onload = () => setLoadedPhoto(image);
    image.src = photoUrl;
    return () => { image.onload = null; };
  }, [photoUrl]);

  const [fontRevision, setFontRevision] = useState(0);
  useEffect(() => {
    const redraw = () => setFontRevision(v => v + 1);
    document.fonts?.addEventListener("loadingdone", redraw);
    return () => document.fonts?.removeEventListener("loadingdone", redraw);
  }, []);
  useLayoutEffect(() => {
    const canvas = overlayRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!playbackPlan || !generated) return;
    ctx.setTransform(canvas.width / aspectSpec.logW, 0, 0, canvas.height / aspectSpec.logH, 0, 0);
    drawRouteOverlay(ctx, {
      plan: playbackPlan, story: generated, stats: activeUpToIdx < 0 ? null : hudStats,
      activeIdx: activeUpToIdx, liveDistanceKm: displayedKm, fade: finaleFadeU, aspect: aspectSpec,
      fontPreset, fontScale, hudInset, hudPosition, photoPosition, mapStyle, isKo, photo,
      photoImage,
    });
  }, [playbackPlan, generated, activeUpToIdx, hudStats, displayedKm, finaleFadeU, aspectSpec,
      fontPreset, fontScale, hudInset, hudPosition, photoPosition, mapStyle, isKo, photo, photoImage, fontRevision]);

  const krHomeCandidates = useMemo(() => {
    const seen = new Map<string, ChecklistVisit>();
    for (const c of filteredChecklists) {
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
  }, [filteredChecklists]);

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
        if (fullscreen) {
          if (!document.fullscreenElement) setFullscreen(false);
          return;
        }
        if (styleModalOpen || videoModalOpen || shareFile) return;
        if (showSettingsMenu) {
          setShowSettingsMenu(false);
          return;
        }
        if (homeMenu) {
          setHomeMenu(homeMenu === "records" ? "actions" : null);
          return;
        }
        if (pickTarget) {
          setPickTarget(null);
          return;
        }
        if (groupStartId) {
          setGroupStartId(null);
          return;
        }
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (homeMenu && homeMenuRef.current && !homeMenuRef.current.contains(target)) {
        setHomeMenu(null);
      }
      if (showSettingsMenu && settingsMenuRef.current && !settingsMenuRef.current.contains(target)) {
        setShowSettingsMenu(false);
      }
    };
    const syncNative = () => {
      if (!document.fullscreenElement && previewRef.current?.dataset.nativeFs === "1") {
        delete previewRef.current.dataset.nativeFs;
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("fullscreenchange", syncNative);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("fullscreenchange", syncNative);
    };
  }, [fullscreen, pickTarget, groupStartId, homeMenu, showSettingsMenu, styleModalOpen, videoModalOpen, shareFile]);

  useEffect(() => {
    const el = previewRef.current;
    if (fullscreen) {
      const stage = stageRef.current;
      if (stage) stage.scrollTop = 0;
      if (el?.requestFullscreen && document.fullscreenElement !== el) {
        el.requestFullscreen()
          .then(() => {
            if (el) el.dataset.nativeFs = "1";
          })
          .catch(() => {});
      }
    } else if (document.fullscreenElement === el && el) {
      document.exitFullscreen().catch(() => {});
      if (el) delete el.dataset.nativeFs;
    }
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 60);
    return () => window.clearTimeout(timer);
  }, [fullscreen]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
      if (viewMode === "globe") setGlobeTick(t => t + 1);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [mobilePane, aspectRatio, viewMode]);

  const handleMapClickForPick = useCallback((lat: number, lon: number) => {
    const target = pickTargetRef.current;
    if (!target) return;
    const roundedLat = Math.round(lat * 100000) / 100000;
    const normLon = Math.round((((((lon + 180) % 360) + 360) % 360) - 180) * 100000) / 100000;

    if (target.kind === "home") {
      setEdits(prev => ({
        ...prev,
        home: { label: prev.home?.label || "시작점", lat: roundedLat, lon: normLon },
      }));
    } else if (target.kind === "new-stop") {
      const stop: CustomStop = {
        id: `cs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        afterStopId: target.afterStopId,
        kind: target.stopKind,
        label:
          target.label.trim() ||
          (target.stopKind === "stay" ? "숙소" : target.stopKind === "home" ? "시작점" : "경유지"),
        lat: roundedLat,
        lon: normLon,
      };
      setEdits(prev => ({ ...prev, customStops: insertCustomPoint(prev.customStops, stop) }));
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
    const ro = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) return;
      setFrameWidth(entry.contentRect.width);
      m.invalidateSize({ animate: false });
    });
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
    if (playbackPlan && (hasOverseas || src.nodes.some(n => n.kind === "custom"))) {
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
    for (const node of src.nodes) {
      if (node.kind === "custom") pts.push([node.lat, toPacificLon(node.lon)]);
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
    const key = `${country}|${year}|${story.stops.length}`;
    if (fitKeyRef.current === key) return;
    fitKeyRef.current = key;
    if (story.stops.length || story.nodes.some(n => n.kind === "custom")) {
      if (viewMode === "globe") {
        globeCamRef.current = computeGlobeOverviewCam();
        setGlobeTick(t => t + 1);
      } else {
        fitView();
      }
    }
  }, [country, year, story.stops.length, viewMode, computeGlobeOverviewCam, fitView]);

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
      if (inPlayback) return;
      const stage = stageRef.current;
      if (stage && stage.scrollHeight > stage.clientHeight && !e.ctrlKey) return;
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
  }, [viewMode, inPlayback]);

  // A tall frame must scroll even when the pointer starts on the map.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const frame = overlayRef.current;
    const map = mapRef.current;
    if (!stage || !frame || !map) return;
    const sync = () => {
      const scroll = !fullscreen && stage.scrollHeight > stage.clientHeight + 1;
      stage.toggleAttribute("data-scroll", scroll);
      if (scroll) {
        map.scrollWheelZoom.disable();
        if (Leaflet.Browser.touch) map.dragging.disable();
      } else {
        map.scrollWheelZoom.enable();
        map.dragging.enable();
      }
    };
    const observer = new ResizeObserver(sync);
    observer.observe(stage);
    observer.observe(frame);
    sync();
    return () => observer.disconnect();
  }, [fullscreen]);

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

    let movingPreview = false;
    if (playMs !== null && playbackPlan) {
      const baseCam = sampleCamera(playbackPlan, playMs);
      if (playing) {
        const next = sampleCamera(playbackPlan, playMs + playbackPlan.sampleStepMs);
        movingPreview = Math.abs(next.zoom - baseCam.zoom) > 0.001 ||
          Math.abs(next.lat - baseCam.lat) + Math.abs(next.pacLon - baseCam.pacLon) > 0.001;
      }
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
      for (const n of src.nodes) {
        if (n.kind !== "custom") continue;
        dots.push({ lat: n.lat, lon: n.lon, radius: n.id === selectedNodeId ? 4 : 2.6,
          color: n.color ?? "#38bdf8", strokeColor: "#fff", strokeWidth: 1 });
      }
      pulses = undefined;
    }

    const bump = () => setGlobeTick(t => t + 1);
    store.ensureBaseTiles(mapStyle, bump);
    const detailPatch =
      playMs !== null
        ? store.prepareSyncDetailForCamera(mapStyle, camLat, camLon, approxZoom, globePreloadedCapZRef.current, movingPreview) ??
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
      dotScale: baseDotScale,
      lineScale: baseLineScale,
      logicalWidth: aspectSpec.logW,
    });
  }, [
    viewMode,
    globeTick,
    playing,
    mapStyle,
    generated,
    story,
    playMs,
    playbackPlan,
    edits.home,
    selectedEventId,
    selectedNodeId,
    baseDotScale,
    baseLineScale,
    aspectSpec.logW,
  ]);

  const leafletUpTo = viewMode === "globe" ? generated.events.length - 1 : activeUpToIdx;

  // Draw dots for non-Seoul region centers + home + custom markers
  useEffect(() => {
    const layer = dotLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    // Group non-Seoul stops by regionKey
    const grouped = new Map<string, { lat: number; lon: number; label: string; isOverseas: boolean; visits: number; species: number; days: number; lastNodeId: string; color?: string }>();
    const visibleStops = generated
      ? generated.events
          .slice(0, leafletUpTo + 1)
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
      const radius = Math.max(0.8, baseRadius * effectiveDotScale);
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
        radius: Math.max(0.8, 6.5 * effectiveDotScale),
        color: "transparent",
        fillColor: "#fef08a",
        fillOpacity: 0.25,
        interactive: false,
      }).addTo(layer);
      const hm = Leaflet.circleMarker([edits.home.lat, pacLon], {
        radius: Math.max(0.8, 3.4 * effectiveDotScale),
        color: "rgba(255,255,255,0.9)",
        weight: 1.1,
        fillColor: "#fef08a",
        fillOpacity: 1,
      });
      hm.bindTooltip(escapeHtml(edits.home.label), { direction: "top", offset: [0, -6] });
      hm.addTo(layer);
    }
  }, [story.stops, generated, leafletUpTo, edits.home, selectedNodeId, effectiveDotScale, isKo, handleMapClickForPick]);

  // Keep finished polylines on the map. Only the moving heads need new
  // geometry each frame. Seeking backwards or entering the finale resets them.
  const leafletFinale = !!playbackPlan && leafletMs !== null &&
    leafletMs >= playbackPlan.introMs + playbackPlan.revealMs;
  const completedArcs = useMemo(() => ({
    layer: Leaflet.layerGroup(), ids: new Set<number>(), lastMs: -1,
  }), [playbackPlan, leafletFinale, effectiveLineScale, viewMode, inPlayback]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    completedArcs.layer.addTo(map);
    return () => { completedArcs.layer.remove(); };
  }, [completedArcs]);
  useEffect(() => {
    const layer = arcLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!generated || !generated.events.length) return;

    const isAnimating = leafletMs !== null && playbackPlan !== null;
    if (!isAnimating) {
      for (let i = 0; i < generated.events.length; i++) {
        const ev = generated.events[i];
        if (ev.kind !== "arc" || ev.coords.length < 2) continue;
        const isSelected = selectedEventId === ev.id;
        // Soft outer glow line (thin & crisp)
        Leaflet.polyline(ev.coords, {
          color: isSelected ? "#ffffff" : ev.color,
          weight: Math.max(0.4, (isSelected ? 5.2 : 2.8) * effectiveLineScale),
          opacity: isSelected ? 0.28 : 0.16,
          lineCap: "round",
          lineJoin: "round",
          interactive: false,
        }).addTo(layer);
        // Bright crisp core line
        const line = Leaflet.polyline(ev.coords, {
          color: isSelected ? "#ffffff" : ev.color,
          weight: Math.max(0.4, (isSelected ? 2.4 : ev.isAir ? 1.2 : 1.1) * effectiveLineScale),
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

    const isFinale = leafletFinale;
    if (leafletMs < completedArcs.lastMs) {
      completedArcs.layer.clearLayers();
      completedArcs.ids.clear();
    }
    completedArcs.lastMs = leafletMs;
    for (let i = 0; i < playbackPlan.timedEvents.length; i++) {
      const te = playbackPlan.timedEvents[i];
      if (leafletMs < te.startMs || completedArcs.ids.has(i)) continue;
      const done = leafletMs >= te.endMs;
      const rawU = done ? 1 : (leafletMs - te.startMs) / Math.max(1, te.endMs - te.startMs);
      const eased = easeEventProgress(te.ev, rawU);

      if (te.ev.kind === "arc" && te.ev.coords.length >= 2) {
        const { pts, head } = done
          ? { pts: te.ev.coords, head: te.ev.coords[te.ev.coords.length - 1] }
          : sliceCoordsProgress(te.ev.coords, eased);

        if (pts.length >= 2) {
          const target = done ? completedArcs.layer : layer;
          if (done) completedArcs.ids.add(i);
          // Outer glow (thin halo)
          Leaflet.polyline(pts, {
            color: te.ev.color,
            weight: Math.max(0.4, (done ? (isFinale ? 3.2 : 2.8) : 4.0) * effectiveLineScale),
            opacity: done ? (isFinale ? 0.25 : 0.14) : 0.24,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(target);
          // Bright crisp core
          Leaflet.polyline(pts, {
            color: te.ev.color,
            weight: Math.max(0.4, (done ? (isFinale ? 1.3 : 1.05) : 1.6) * effectiveLineScale),
            opacity: done ? (isFinale ? 0.94 : 0.78) : 0.98,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(target);
          if (!done) {
            Leaflet.polyline(pts, {
              color: "#ffffff",
              weight: Math.max(0.4, 0.6 * effectiveLineScale),
              opacity: 0.80,
              lineCap: "round",
              lineJoin: "round",
              interactive: false,
            }).addTo(layer);
          }
        }

        if (!done && te.ev.motionIcon) {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          const ctx = canvas.getContext("2d");
          const heading = motionHeading(te.ev.coords, eased, point => {
            const projected = Leaflet.CRS.EPSG3857.latLngToPoint(Leaflet.latLng(point), 10);
            return [projected.x, projected.y];
          });
          if (ctx) drawMotionIcon(ctx, te.ev.motionIcon, 32, 32, heading, 2);
          const size = 32 * previewScale;
          canvas.style.width = canvas.style.height = size + "px";
          Leaflet.marker(head, {
            icon: Leaflet.divIcon({ html: canvas, className: "route-motion-marker", iconSize: [size, size] }),
            interactive: false, keyboard: false,
          }).addTo(layer);
        } else if (!done) {
          Leaflet.circleMarker([head[0], head[1]], {
            radius: Math.max(0.8, (te.ev.isAir ? 5.2 : 4.6) * effectiveDotScale),
            color: "transparent",
            fillColor: te.ev.color,
            fillOpacity: 0.24,
            interactive: false,
          }).addTo(layer);
          Leaflet.circleMarker([head[0], head[1]], {
            radius: Math.max(0.8, (te.ev.isAir ? 2.4 : 2.1) * effectiveDotScale),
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
  }, [completedArcs, previewScale, leafletFinale, generated, leafletMs, playbackPlan, selectedEventId, effectiveDotScale, effectiveLineScale, handleMapClickForPick]);

  const lastMobilePane = useRef<MobilePane | null>(null);
  useEffect(() => {
    const mobile = window.matchMedia("(width < 1000px)");
    const sync = () => {
      if (!mobile.matches) return;
      if (lastMobilePane.current === mobilePane) return;
      lastMobilePane.current = mobilePane;
      countUsage(mobilePane === "map" ? "route_preview" : "route_editor");
    };
    sync();
    mobile.addEventListener("change", sync);
    return () => mobile.removeEventListener("change", sync);
  }, [mobilePane]);

  const pendingFocus = useRef<string | null>(null);
  useEffect(() => { pendingFocus.current = null; }, [country, year, detailMode]);

  const stepHistory = useCallback((direction: "undo" | "redo") => {
    setEdits(direction);
    setGroupStartId(null);
    setPickTarget(null);
    setHomeMenu(null);
    setInsertDraft(null);
    setSelectedEventId(null);
    setSelectedNodeId(null);
    pendingFocus.current = null;
  }, []);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]") || fullscreen || videoState) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest("input, textarea, select"))) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const redo = key === "y" || e.shiftKey;
      if (redo ? !canRedo : !canUndo) return;
      e.preventDefault();
      stepHistory(redo ? "redo" : "undo");
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [canUndo, canRedo, fullscreen, videoState, stepHistory]);

  const handleOpenPreview = () => {
    const target = pendingFocus.current
      ? story.nodes.find(n => n.id === pendingFocus.current && n.kind !== "hidden")
      : undefined;
    pendingFocus.current = null;
    if (isDirty) {
      setAppliedEdits(edits);
      setSelectedEventId(null);
      setPlaying(false);
      setPlayMs(null);
      if (!target) window.setTimeout(() => fitView(), 90);
    }
    setMobilePane("map");
    if (target) focusSchedule(target);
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
    const planKey = `${mapStyle}|${viewMode}|${detailMode}|${aspectRatio}|${videoDurationSec}|${playbackPlan.timedEvents.length}|${playbackPlan.overview.lat.toFixed(2)}|${playbackPlan.overview.pacLon.toFixed(2)}`;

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
            aspectSpec.logW,
            aspectSpec.logH,
          );
          if (abort.cancelled) return;
          const m = mapRef.current;
          const first = playbackPlan.samples[0];
          if (m && first) {
            m.setView([first.lat, first.pacLon], first.zoom + Math.log2(previewScale), { animate: false });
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
    const targetStory = isDirty ? story : generated;
    if (!map || !targetStory.events.length) return;
    countUsage("route_generate");
    if (isDirty) setAppliedEdits(edits);

    const abort: VideoAbortHandle = { cancelled: false };
    videoAbortRef.current = abort;
    setVideoState({ phase: "prep", progress: 0 });

    const isTouchMobile =
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const labelTag = [country || (isKo ? "전세계" : "World"), year.replaceAll(",", "-") || ""].filter(Boolean).join("-");

    try {
      const file = await exportRouteVideo({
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
        photoDurationSec,
        fontScale,
        fontPreset,
        hudInset,
        hudPosition,
        photoPosition,
        aspectRatio,
        routePhotos,
        viewMode,
        detailMode,
        abort,
        onPhase: setVideoState,
      });
      if (abort.cancelled) return;
      if (!file) throw new Error("Empty video");
      setPlaying(false);
      setShareFile(file);
    } catch {
      if (!abort.cancelled) {
        alert(L("경로 영상 생성 중 오류가 발생했습니다.", "Failed to export route video."));
      }
    } finally {
      if (videoAbortRef.current === abort) {
        videoAbortRef.current = null;
        setVideoState(null);
      }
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

  const handleUnlinkTransitions = (nodesToUnlink: StoryNode[]) => {
    const keys = nodesToUnlink
      .filter(n => (n.kind === "visit" || n.kind === "custom") && n.transitionKey)
      .map(n => ({ key: n.transitionKey!, isDefaultReturn: Boolean(n.isDefaultReturn) }));
    if (!keys.length) return;
    setEdits(prev => {
      const next = { ...prev.transitionOverrides };
      for (const { key, isDefaultReturn } of keys) {
        if (isDefaultReturn) delete next[key];
        else next[key] = "home";
      }
      return { ...prev, transitionOverrides: next };
    });
    setGroupStartId(null);
  };

  const outgoingLegs = useMemo(() => new Map(story.events.flatMap(ev =>
    ev.departureId ? [[ev.departureId, ev] as const] : [])), [story.events]);
  const visitsById = useMemo(() => new Map(filteredChecklists.map(c => [c.subId, c])), [filteredChecklists]);
  const schedule = useMemo(() => story.nodes.flatMap(n => {
    if (n.kind === "visit" && n.stop) return [n.stop.id];
    if (n.kind === "custom" && n.customStop) return [n.customStop.id];
    return [];
  }), [story.nodes]);
  const stopIndices = useMemo(() => new Map(schedule.map((id, i) => [id, i])), [schedule]);
  const startIdx = groupStartId ? stopIndices.get(groupStartId) : undefined;
  useEffect(() => { setGroupStartId(null); }, [country, year, detailMode]);
  useEffect(() => {
    if (startIdx === undefined || startIdx >= schedule.length - 1) setGroupStartId(null);
  }, [startIdx, schedule.length]);

  const focusSchedule = (node: StoryNode) => {
    if (playPrepAbortRef.current) {
      playPrepAbortRef.current.cancelled = true;
      playPrepAbortRef.current = null;
      setPlayPrepProgress(null);
    }
    setPlaying(false);
    setPlayMs(null);
    setSelectedEventId(null);
    setSelectedNodeId(node.id);
    // Wait until the mobile preview has a measurable size.
    requestAnimationFrame(() => {
      const stage = stageRef.current;
      if (!stage) return;
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
      if (viewMode === "globe") {
        const canvas = globeCanvasRef.current;
        if (!canvas) return;
        globeCamRef.current = {
          lat: node.lat, lon: node.lon,
          camD: zoomToGlobeDistance(8, node.lat, canvas.clientWidth, canvas.clientHeight),
        };
        setGlobeTick(t => t + 1);
      } else {
        mapRef.current?.invalidateSize({ pan: false }).setView([node.lat, toPacificLon(node.lon)], 9, { animate: false });
      }
    });
  };

  const handleGroupSelectedRange = (endIdx: number) => {
    if (startIdx === undefined || endIdx <= startIdx) return;
    setEdits(prev => {
      const next = { ...prev.transitionOverrides };
      for (let i = startIdx; i < endIdx; i++) {
        next[`${schedule[i]}->${schedule[i + 1]}`] = "stay";
      }
      return { ...prev, transitionOverrides: next };
    });
    setGroupStartId(null);
  };

  const tripGroups = useMemo(() => {
    type TripGroup = {
      key: string;
      color?: string;
      isHidden?: boolean;
      nodes: StoryNode[];
    };
    const groups: TripGroup[] = [];
    for (const node of story.nodes) {
      // Implicitly returning home between blocks — hide home-start / home-return / home-end filler rows
      if (node.kind === "home-start" || node.kind === "home-return" || node.kind === "home-end") {
        continue;
      }
      if (node.kind === "hidden") {
        groups.push({ key: node.id, isHidden: true, nodes: [node] });
        continue;
      }
      const prev = groups[groups.length - 1];
      const prevTrip = prev && !prev.isHidden ? prev.nodes[0]?.tripIndex : undefined;
      if (prev && !prev.isHidden && prevTrip !== undefined && prevTrip === node.tripIndex) {
        prev.nodes.push(node);
      } else {
        groups.push({
          key: `trip:${node.tripIndex ?? node.id}:${node.id}`,
          color: node.color,
          nodes: [node],
        });
      }
    }
    return groups;
  }, [story.nodes]);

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

  const handleStartPick = (target: PickTarget) => {
    setPickTarget(target);
    if (window.innerWidth < 1000) setMobilePane("map");
  };

  const editPhoto = (cue: RoutePhotoCue) => {
    setInsertDraft(current => current?.editingCueId === cue.id ? null : {
      afterStopId: cue.afterStopId, editingCueId: cue.id, stopKind: "photo",
      label: cue.caption ?? "", photoShow: cue.mode === "show",
      pendingPhoto: cue.photoId ? routePhotos[cue.photoId] : undefined,
    });
  };

  const updatePhotos = async (change: File[] | { mediaId: string } | { remove: string }) => {
    if (!insertDraft || insertDraft.photoBusy) return;
    const request = Symbol();
    setInsertDraft(d => d && { ...d, photoBusy: true, photoRequest: request, photoError: undefined });
    try {
      let parts = [...photoParts(insertDraft.pendingPhoto)];
      if (Array.isArray(change)) {
        for (const file of change) parts.push(await prepareRoutePhoto(file));
      } else if ("remove" in change) {
        parts = parts.filter(p => p.id !== change.remove);
      } else if (parts.some(p => p.mediaId === change.mediaId)) {
        parts = parts.filter(p => p.mediaId !== change.mediaId);
      } else {
        const response = await fetch(`/api/route-photo?id=${encodeURIComponent(change.mediaId)}`, {
          credentials: "omit", referrerPolicy: "no-referrer",
        });
        if (!response.ok) throw new Error("Photo unavailable");
        parts.push({ ...await prepareRoutePhoto(await response.blob()), mediaId: change.mediaId });
      }
      const prepared = await composeRoutePhotos(parts);
      setInsertDraft(d => d?.photoRequest === request ? { ...d, pendingPhoto: prepared, photoBusy: false } : d);
    } catch {
      const photoError = L("사진을 불러오지 못했습니다. 다시 시도하거나 기기에서 선택해 주세요.",
        "Could not load the photo. Try again or choose a file from your device.");
      setInsertDraft(d => d?.photoRequest === request ? { ...d, photoBusy: false, photoError } : d);
    }
  };

  const handleDeletePhotoCue = (cue: RoutePhotoCue) => {
    setInsertDraft(null);
    setEdits(prev => ({ ...prev, photoCues: (prev.photoCues ?? []).filter(c => c.id !== cue.id) }));
  };

  const addPoint = (point: RoutePoint, kind: CustomStopKind) => {
    if (!insertDraft) return;
    const stop: CustomStop = {
      id: `cs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      afterStopId: insertDraft.afterStopId, kind, label: point.label, lat: point.lat, lon: point.lon,
    };
    setEdits(prev => ({ ...prev, customStops: insertCustomPoint(prev.customStops, stop) }));
    setInsertDraft(null);
  };

  const handleConfirmPhoto = () => {
    if (!insertDraft) return;
    if (insertDraft.stopKind === "photo") {
      const photoTarget = insertDraft.afterStopId.replace(/^before:/, "");
      const show = insertDraft.photoShow !== false;
      if (show) {
        if (!insertDraft.pendingPhoto) {
          photoInputRef.current?.click();
          return;
        }
        const photo = insertDraft.pendingPhoto;
        setRoutePhotos(prev => ({ ...prev, [photo.id]: photo }));
        const cue: RoutePhotoCue = {
          id: `pc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          afterStopId: photoTarget,
          mode: "show",
          photoId: photo.id,
          caption: insertDraft.label.trim() || undefined,
        };
        setEdits(prev => ({
          ...prev,
          photoCues: [...(prev.photoCues ?? []).filter(c => c.afterStopId !== photoTarget), cue],
        }));
      } else {
        const cue: RoutePhotoCue = {
          id: `pc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          afterStopId: photoTarget,
          mode: "hide",
        };
        setEdits(prev => ({
          ...prev,
          photoCues: [...(prev.photoCues ?? []).filter(c => c.afterStopId !== photoTarget), cue],
        }));
      }
      setInsertDraft(null);
      return;
    }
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

  const setMotionIcon = (ids: string[], icon?: MotionIcon) => {
    setEdits(prev => {
      const motionIcons = { ...prev.motionIcons };
      for (const id of ids) {
        if (icon) motionIcons[id] = icon;
        else delete motionIcons[id];
      }
      return { ...prev, motionIcons };
    });
    setInsertDraft(null);
  };
  const motionLabels: Record<MotionIcon, string> = {
    plane: L("비행기", "Plane"), car: L("자동차", "Car"), train: L("기차", "Train"),
    ship: L("배", "Boat"), walk: L("도보", "Walk"), bike: L("자전거", "Bike"),
  };
  const renderMotionOptions = (ids: string[], current?: MotionIcon) => (
    <>
      <div className="routes-motion-options">
        {(Object.keys(motionLabels) as MotionIcon[]).map(icon => (
          <button key={icon} type="button" aria-pressed={current === icon}
            onClick={() => setMotionIcon(ids, icon)}>
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" fillRule="evenodd">
              <path d={motionPaths[icon]} />
            </svg>
            {motionLabels[icon]}
          </button>
        ))}
      </div>
      <button type="button" className="routes-mini-btn" onClick={() => setMotionIcon(ids)}>
        {L("기본 점으로 되돌리기", "Restore default dot")}
      </button>
    </>
  );
  const renderGroupMotion = (key: string, nodes: StoryNode[]) => {
    // A leg belongs to the group only if its departure precedes the last stop.
    const ids = nodes.flatMap(node => {
      const id = node.kind === "visit" ? node.stop?.id : node.customStop?.id;
      return id ? [id] : [];
    }).slice(0, -1).filter(id => outgoingLegs.has(id));
    if (!ids.length) return null;
    const icons = new Set(ids.map(id => outgoingLegs.get(id)?.motionIcon));
    const mixed = icons.size > 1;
    const current = mixed ? undefined : outgoingLegs.get(ids[0])?.motionIcon;
    const state = mixed ? L("혼합", "Mixed") : current ? motionLabels[current] : L("기본 점", "Default dot");
    const label = L("그룹 이동 아이콘", "Group motion icon") + " · " + state;
    const open = insertDraft?.afterStopId === key && insertDraft.stopKind === "motion";
    return <>
      <button type="button" className="routes-mini-btn routes-group-motion" title={label}
        aria-label={label} aria-expanded={open}
        onClick={() => setInsertDraft(open ? null : { afterStopId: key, stopKind: "motion", label: "" })}>
        {mixed ? state : (
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" fillRule="evenodd">
            {current ? <path d={motionPaths[current]} /> : <circle cx="12" cy="12" r="5" />}
          </svg>
        )}
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="routes-insert-card routes-group-motion-panel">
          <small>{L(`그룹 내 ${ids.length}개 이동 구간에 적용`, `Apply to all legs in this group (${ids.length})`)}</small>
          {renderMotionOptions(ids, current)}
        </div>
      )}
    </>;
  };
  const renderMotionRow = (id: string) => {
    const leg = outgoingLegs.get(id);
    const icon = leg?.motionIcon;
    if (!leg || !icon) return null;
    const label = motionLabels[icon] + " · " + leg.from.label + " → " + leg.to.label;
    return (
      <div className="route-motion-anchor">
        <button type="button" className="route-motion-row" title={label} aria-label={label}
          aria-expanded={insertDraft?.afterStopId === id && insertDraft.stopKind === "motion"}
          onClick={() => setInsertDraft(d => d?.afterStopId === id && d.stopKind === "motion"
            ? null : { afterStopId: id, stopKind: "motion", label: "" })}>
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" fillRule="evenodd">
            <path d={motionPaths[icon]} />
          </svg>
        </button>
      </div>
    );
  };
  const firstStop = story.stops[0];
  const beforeKey = firstStop ? beforeVisitKey(firstStop.id) : undefined;
  const renderInsertMenu = (draft: InsertDraft, stop?: VisitStop, custom?: CustomStop) => (
    <>
      {!draft.editingCueId && <div className="routes-insert-kinds">
        <button type="button" onClick={() => {
          handleStartPick({ kind: "new-stop", afterStopId: draft.afterStopId, stopKind: "waypoint",
            label: L("경유지", "Waypoint") });
          setInsertDraft(null);
        }}>{L("직접 찍기", "Pick on map")}</button>
        {([
          ["search", L("검색해서 넣기", "Search places")],
          ["airport", L("공항 넣기", "Add airport")],
          ["home", L("시작점 넣기", "Add start point")],
          ["photo", L("사진 넣기", "Add photo")],
          ["motion", L("이동 아이콘", "Travel icon")],
        ] as const).map(([kind, label]) => (
          <button type="button" key={kind} className={draft.stopKind === kind ? "is-active" : undefined}
            onClick={() => {
              if (kind === "home" && edits.home) addPoint(edits.home, "home");
              else setInsertDraft({ ...draft, stopKind: kind });
            }}>{label}</button>
        ))}
        {custom && <button type="button" onClick={() => {
          handleStartPick({ kind: "edit-stop", stopId: custom.id, label: custom.label });
          setInsertDraft(null);
        }}>{L("위치 수정", "Move pin")}</button>}
      </div>}
      {draft.stopKind === "motion" && (() => {
        const leg = outgoingLegs.get(draft.afterStopId);
        if (!leg) return <small>{L("이 위치에서 출발하는 이동 구간이 없습니다.", "No outgoing leg from this point.")}</small>;
        return <>
          <small>{leg.from.label} → {leg.to.label}</small>
          {renderMotionOptions([draft.afterStopId], leg.motionIcon)}
        </>;
      })()}
      {draft.stopKind === "home" && !edits.home && (
        <small>{L("상단에서 시작점을 먼저 지정해 주세요.", "Set the start point in the toolbar first.")}</small>
      )}
      {(draft.stopKind === "search" || draft.stopKind === "airport") && (
        <RoutePlaceSearch key={draft.stopKind} airport={draft.stopKind === "airport"} visits={checklists}
          onPick={place => addPoint(place, draft.stopKind === "airport" ? "airport" : "waypoint")} />
      )}
      {draft.stopKind === "photo" && draft.afterStopId === beforeKey && (
        <small>{L("첫 일정 도착 시 표시됩니다.", "Shown on arrival at the first stop.")}</small>
      )}
      {draft.stopKind === "photo" && (
        <>
          <label className="routes-flag-check">
            <input
              type="checkbox"
              checked={draft.photoShow !== false}
              onChange={e =>
                setInsertDraft(d => (d ? { ...d, photoShow: e.target.checked } : d))
              }
            />
            <span>
              {L(
                `사진 표시 (도착 후 ${photoDurationSec}초, 해제 시 도착부터 숨김)`,
                `Show for ${photoDurationSec}s on arrival (uncheck to hide on arrival)`,
              )}
            </span>
          </label>

          {draft.photoShow !== false && (
            <>
              {stop && <RoutePhotoPicker
                visits={[...new Set(stop.subIds)].flatMap(id => visitsById.get(id) ?? [])}
                busy={draft.photoBusy}
                selected={photoParts(draft.pendingPhoto).flatMap(p => p.mediaId ? [p.mediaId] : [])}
                onPick={mediaId => void updatePhotos({ mediaId })}
              />}
              {draft.photoError && <small role="alert">{draft.photoError}</small>}
              {draft.pendingPhoto && (
                <div className="route-photo-composition">
                  <img className="routes-photo-draft-preview" src={draft.pendingPhoto.dataUrl}
                    alt={L("사진 미리보기", "Photo preview")} />
                  <div>
                    {photoParts(draft.pendingPhoto).map((part,i) => (
                      <button type="button" key={part.id} disabled={draft.photoBusy}
                        aria-label={isKo ? `사진 ${i+1} 제외` : `Remove photo ${i+1}`}
                        onClick={() => void updatePhotos({ remove: part.id })}>
                        <img src={part.dataUrl} alt="" /><X size={13} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="routes-photo-picker-row">
                <button
                  type="button"
                  className="routes-mini-btn"
                  disabled={draft.photoBusy}
                  onClick={() => photoInputRef.current?.click()}
                >
                  <ImageIcon size={13} />
                  {draft.photoBusy
                    ? L("불러오는 중...", "Loading...")
                    : draft.pendingPhoto
                      ? L("사진 더 선택", "Add more photos")
                      : L("기기에서 선택", "Choose from device")}
                </button>
              </div>
              <input
                type="text"
                placeholder={L("사진 캡션 (선택)", "Caption (optional)")}
                value={draft.label}
                onChange={e =>
                  setInsertDraft(d => (d ? { ...d, label: e.target.value } : d))
                }
              />
            </>
          )}

          <div className="routes-insert-actions">
            <button
              type="button"
              className="primary"
              disabled={
                draft.photoBusy ||
                (draft.photoShow !== false && !draft.pendingPhoto)
              }
              onClick={handleConfirmPhoto}
            >
              {draft.photoShow === false ? (
                <>
                  <ImageOff size={13} />
                  {L("사진 숨김 적용", "Hide photo here")}
                </>
              ) : (
                <>
                  <ImageIcon size={13} />
                  {draft.editingCueId ? L("수정 완료", "Save changes") : L("사진 추가", "Add photo")}
                </>
              )}
            </button>
            <button type="button" onClick={() => setInsertDraft(null)}>
              {L("취소", "Cancel")}
            </button>
          </div>
        </>
      )}
    </>
  );

  const pickLabel = pickTarget
    ? pickTarget.kind === "home"
      ? L("시작점 위치", "Start point")
      : pickTarget.kind === "new-stop"
        ? pickTarget.label || L("추가할 지점", "New stop")
        : pickTarget.label || L("수정할 지점", "Stop location")
    : "";

  const missingSpeciesKeys =
    checklists.length > 0 && !checklists.some(c => Array.isArray(c.speciesKeys) && c.speciesKeys.length > 0);
  const eventCountForVideo = (isDirty ? story : generated).events.length;
  return (
    <div
      className="routes-panel"
      data-fullscreen={fullscreen || undefined}
      data-mobile-pane={mobilePane}
      data-picking={pickTarget ? "true" : undefined}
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
      <input
        hidden
        ref={photoInputRef}
        type="file"
        accept="image/*" multiple
        onChange={e => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void updatePhotos(files);
        }}
      />
      {/* Sharp eBird-style Top Header Bar */}
      <div className="routes-topbar" role="toolbar" aria-label={L("경로 상단 설정", "Route toolbar")}>
        {/* Start point selector */}
        <div className="routes-tb-group routes-tb-home" ref={homeMenuRef}>
          <div className="routes-home-info">
            <MapPin size={14} aria-hidden="true" />
            <span className="routes-home-label">{L("시작점", "Start")}:</span>
            <strong title={edits.home?.label}>{edits.home ? edits.home.label : L("미설정", "Not set")}</strong>
          </div>
          <div className="routes-home-actions">
            {edits.home ? (
              <button type="button" className="routes-mini-btn" aria-label={L("시작점 삭제", "Remove start point")}
                onClick={() => {
                  if (!window.confirm(L("시작점을 삭제할까요?", "Remove the start point?"))) return;
                  setEdits(prev => ({ ...prev, home: null }));
                }}>
                <Trash2 size={12} />{L("삭제", "Remove")}
              </button>
            ) : (
              <button type="button" aria-expanded={!!homeMenu}
                className={homeMenu || pickTarget?.kind === "home" ? "routes-mini-btn is-active" : "routes-mini-btn"}
                onClick={() => {
                  setPickTarget(null);
                  setShowSettingsMenu(false);
                  setHomeMenu(prev => prev ? null : "actions");
                }}>
                {L("시작점 지정", "Set start")}<ChevronDown size={12} />
              </button>
            )}
          </div>
          {homeMenu === "actions" && (
            <div className="routes-home-menu routes-home-options routes-popover">
              <button type="button" onClick={() => {
                setHomeMenu(null);
                handleStartPick({ kind: "home" });
              }}>
                <Crosshair size={14} />{L("지도에서 찍기", "Pick on map")}
              </button>
              <button type="button" onClick={() => setHomeMenu("records")}>
                <List size={14} />{L("기록에서 선택", "Choose from records")}
              </button>
            </div>
          )}
          {homeMenu === "records" && (
            <div className="routes-home-menu routes-popover">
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
                      setHomeMenu(null);
                    }}
                  >
                    <span className="truncate">{c.loc}</span>
                    <small>{c.date}</small>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Settings and desktop save */}
        <div className="routes-tb-group routes-tb-right">
          <div className="routes-history">
            <button type="button" className="routes-mini-btn plain routes-icon-action"
              title={L("실행 취소", "Undo")} aria-label={L("실행 취소", "Undo")}
              disabled={!canUndo || !!videoState} onClick={() => stepHistory("undo")}>
              <Undo2 size={16} />
            </button>
            <button type="button" className="routes-mini-btn plain routes-icon-action"
              title={L("다시 실행", "Redo")} aria-label={L("다시 실행", "Redo")}
              disabled={!canRedo || !!videoState} onClick={() => stepHistory("redo")}>
              <Redo2 size={16} />
            </button>
          </div>
          <div className="routes-settings-anchor" ref={settingsMenuRef}>
            <button
              type="button"
              className={showSettingsMenu ? "routes-mini-btn is-active" : "routes-mini-btn"}
              aria-expanded={showSettingsMenu}
              aria-label={L("경로 표시 설정", "Route display settings")}
              onClick={() => {
                setHomeMenu(null);
                setShowSettingsMenu(v => !v);
              }}
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
              {L("설정", "Settings")}
            </button>

            {showSettingsMenu && (
              <div className="routes-settings-popover routes-popover" role="dialog" aria-label={L("경로 표시 설정", "Route display settings")}>
                <div className="routes-settings-head">
                  <strong>{L("표시 및 영상 설정", "Display & video settings")}</strong>
                  <button
                    type="button"
                    className="routes-mini-btn plain"
                    aria-label={L("닫기", "Close")}
                    onClick={() => setShowSettingsMenu(false)}
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="routes-map-settings">
                  <button type="button" className="routes-mini-btn" aria-haspopup="dialog"
                    aria-label={L("지도 스타일", "Map style")}
                    onClick={() => { setShowSettingsMenu(false); setStyleModalOpen(true); }}>
                    <MapIcon size={14} />
                    {L("지도", "Map")} · {isKo ? MAP_STYLES[mapStyle].labelKo : MAP_STYLES[mapStyle].labelEn}
                  </button>
                  <div className="routes-view-toggle" role="group" aria-label={L("지도 보기", "Map view")}>
                    <button type="button" aria-pressed={viewMode === "2d"} onClick={() => setViewMode("2d")}>
                      <MapIcon size={13} />2D
                    </button>
                    <button type="button" aria-pressed={viewMode === "globe"} onClick={() => setViewMode("globe")}>
                      <Globe size={13} />3D
                    </button>
                  </div>
                </div>

                <div className="routes-map-settings">
                  <span className="routes-font-label">{L("경로 상세도", "Route detail")}</span>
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
                </div>

                <div className="routes-style-sliders" role="group" aria-label={L("점 크기, 선 두께, 글자 크기 및 박스 여백", "Dot size, line width, font size and HUD margin")}>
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
                      min={0.7}
                      max={1.8}
                      step={0.1}
                      value={fontScale}
                      onChange={e => setFontScale(Number(e.target.value))}
                    />
                  </div>

                  <div className="routes-slider-field">
                    <div className="routes-slider-head">
                      <label htmlFor="routes-hud-inset">{L("박스 여백", "HUD margin")}</label>
                      <button
                        type="button"
                        className={hudInset !== 16 ? "routes-slider-val is-modified" : "routes-slider-val"}
                        title={L("기본 여백(16px)으로 초기화", "Reset to default (16px)")}
                        onClick={() => setHudInset(16)}
                      >
                        {hudInset}px
                        {hudInset !== 16 && <RotateCcw size={10} aria-hidden="true" />}
                      </button>
                    </div>
                    <input
                      id="routes-hud-inset"
                      type="range"
                      min={0}
                      max={30}
                      step={2}
                      value={hudInset}
                      onChange={e => setHudInset(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="routes-font-row" role="group" aria-label={L("사진 표시 시간", "Photo duration")}>
                  <span className="routes-font-label">{L("사진 표시 시간", "Photo duration")}</span>
                  <div className="routes-photo-durations">
                    {[1, 2, 3, 4, 5].map(sec => (
                      <button
                        key={sec}
                        type="button"
                        className={photoDurationSec === sec ? "routes-font-pill is-active" : "routes-font-pill"}
                        aria-pressed={photoDurationSec === sec}
                        onClick={() => {
                          setPhotoDurationSec(sec);
                          savePref("routes.photoDurationSec", sec);
                        }}
                      >
                        {sec}{L("초", "s")}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="routes-font-row" role="group" aria-label={L("화면 비율 선택", "Aspect ratio")}>
                  <span className="routes-font-label">{L("화면 비율", "Aspect ratio")}</span>
                  <div className="routes-aspect-pills">
                    {(Object.values(ROUTE_ASPECT_PRESETS)).map(spec => (
                      <button
                        key={spec.id}
                        type="button"
                        className={aspectRatio === spec.id ? "routes-font-pill is-active" : "routes-font-pill"}
                        aria-pressed={aspectRatio === spec.id}
                        onClick={() => setAspectRatio(spec.id)}
                      >
                        {spec.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="routes-font-row" role="group" aria-label={L("영상 글꼴 선택", "Video font preset")}>
                  <span className="routes-font-label">{L("영상 글꼴", "Video font")}</span>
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
              </div>
            )}
          </div>

          {videoState ? (
            <button
              type="button"
              className="routes-mini-btn danger-ghost routes-desktop-save-btn"
              onClick={handleCancelVideo}
            >
              <Square size={12} />
              {videoState.phase === "prep"
                ? isKo ? `지도 ${videoState.progress}%` : `Map ${videoState.progress}%`
                : isKo ? `녹화 ${videoState.progress}%` : `Rec ${videoState.progress}%`}
            </button>
          ) : (
            <button
              type="button"
              className="routes-mini-btn routes-video-btn routes-desktop-save-btn"
              disabled={eventCountForVideo === 0}
              onClick={() => void handleStartVideo(videoDurationSec)}
            >
              <Share2 size={13} />
              {L("공유", "Share")}
            </button>
          )}
        </div>
      </div>

      <div className="routes-mobile-switch" role="tablist" aria-label={L("경로 보기 전환", "Routes view")}>
        <button type="button" role="tab" aria-selected={mobilePane === "map"} onClick={handleOpenPreview}>
          <MapIcon size={14} />
          {L("미리보기", "Preview")}
        </button>
        <button type="button" role="tab" aria-selected={mobilePane === "list"} onClick={() => setMobilePane("list")}>
          <List size={14} />
          {L("목록 편집", "Edit List")}
        </button>
        {videoState ? (
          <button
            type="button"
            className="routes-mobile-save-btn danger-ghost"
            onClick={handleCancelVideo}
          >
            <Square size={13} />
            {videoState.phase === "prep"
              ? isKo ? `지도 ${videoState.progress}%` : `Map ${videoState.progress}%`
              : isKo ? `녹화 ${videoState.progress}%` : `Rec ${videoState.progress}%`}
          </button>
        ) : (
          <button
            type="button"
            className="routes-mobile-save-btn routes-video-btn"
            disabled={eventCountForVideo === 0}
            onClick={() => void handleStartVideo(videoDurationSec)}
          >
            <Share2 size={14} />
            {L("공유", "Share")}
          </button>
        )}
      </div>

      <div className="routes-split">
        {/* Left pane: Editor */}
        <aside className="routes-editor" aria-label={L("경로 편집", "Route editor")}>
          {missingSpeciesKeys && (
            <div className="routes-reupload-bar">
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
            </div>
          )}

          {/* Visit blocks grouped by trip (gaps between groups imply returning home) */}
          <div className="routes-list">
            {beforeKey && (
              <div className="routes-before-first">
                <button type="button" className="routes-item routes-empty-insert"
                  aria-label={L("첫 일정 앞에 추가", "Add before first stop")}
                  aria-expanded={insertDraft?.afterStopId === beforeKey}
                  onClick={() => setInsertDraft(d => d?.afterStopId === beforeKey
                    ? null : { afterStopId: beforeKey, label: "" })}>
                  <Plus size={20} />
                </button>
                {renderMotionRow(beforeKey)}
                {insertDraft?.afterStopId === beforeKey && (
                  <div className="routes-insert-card">
                    {renderInsertMenu(insertDraft, firstStop)}
                  </div>
                )}
              </div>
            )}
            {tripGroups.map(group => {
              const visitCount = group.nodes.filter(n => n.kind === "visit" || n.kind === "custom").length;
              const isLinkedBlock = !group.isHidden && visitCount >= 2;
              const canUnblock = isLinkedBlock && group.nodes.some(n => (n.kind === "visit" || n.kind === "custom") && n.transitionKey);
              const firstDate = group.nodes.find(n => n.stop)?.stop?.startDate ?? "";
              const lastDate = [...group.nodes].reverse().find(n => n.stop)?.stop?.endDate ?? firstDate;

              return (
                <div
                  key={group.key}
                  className={isLinkedBlock ? "routes-trip-group is-linked" : "routes-trip-group"}
                  style={isLinkedBlock && group.color ? ({ "--trip-color": group.color } as CSSProperties) : undefined}
                >
                  {isLinkedBlock && (
                    <div className="routes-trip-group-head">
                      <span className="routes-trip-group-meta">
                        {firstDate && formatDateRange(firstDate, lastDate) + " · "}
                        {isKo ? `${visitCount}개 일정` : `${visitCount} stops`}
                      </span>
                      {canUnblock && (
                        <button
                          type="button"
                          className="routes-mini-btn routes-unblock-btn"
                          onClick={() => handleUnlinkTransitions(group.nodes)}
                        >
                          {L("블록 전체 해제", "Ungroup all")}
                        </button>
                      )}
                      {renderGroupMotion(group.key, group.nodes)}
                    </div>
                  )}

                  <div className="routes-trip-group-items">
                    {group.nodes.map(node => {
                      const stop = node.stop;
                      const isHiddenNode = node.kind === "hidden";
                      const isVisitNode = node.kind === "visit";
                      const isPhotoNode = node.kind === "photo" && Boolean(node.photoCue);
                      const photoThumb = isPhotoNode && node.photoCue?.photoId ? routePhotos[node.photoCue.photoId] : undefined;
                      const insertId = isVisitNode ? stop?.id : node.customStop?.id;
                      const stopIdx = insertId ? stopIndices.get(insertId) : undefined;
                      const isGroupStart = startIdx !== undefined && stopIdx === startIdx;
                      const canEndGroup = startIdx !== undefined && stopIdx !== undefined && stopIdx > startIdx;
                      const groupLabel = canEndGroup ? L("그룹 닫기", "End group")
                        : isGroupStart ? L("시작 취소", "Cancel group start") : L("그룹 시작", "Start group");
                      const isInsertOpen = insertDraft?.editingCueId
                        ? insertDraft.editingCueId === node.photoCue?.id
                        : !!insertId && insertDraft?.afterStopId === insertId;

                      const addButton = insertId && (
                        <button type="button" aria-expanded={isInsertOpen}
                          className={isInsertOpen ? "routes-mini-btn is-active routes-icon-action" : "routes-mini-btn plain routes-icon-action"}
                          title={L("위치 또는 사진 추가", "Add location or photo")}
                          aria-label={L("위치 또는 사진 추가", "Add location or photo")}
                          onClick={() => setInsertDraft(isInsertOpen ? null : { afterStopId: insertId, label: "" })}>
                          <Plus size={20} />
                        </button>
                      );

                      return (
                        <div className="routes-entry" key={node.id}>
                          <div
                            ref={el => {
                              if (el) nodeElMapRef.current.set(node.id, el);
                              else nodeElMapRef.current.delete(node.id);
                            }}
                            className={`routes-item is-${node.kind}${isPhotoNode && node.photoCue?.mode === "hide" ? " is-photo-hide" : ""}${stop?.isHomeRegion && !isHiddenNode ? " is-seoul" : ""}${stop?.isOverseas && !isHiddenNode ? " is-overseas" : ""}${selectedNodeId === node.id ? " is-selected" : ""}${isGroupStart ? " is-range-selected" : ""}`}
                            onClick={() => {
                              if (isHiddenNode) return;
                              if (node.photoCue) { editPhoto(node.photoCue); return; }
                              if (previewRef.current?.getClientRects().length) {
                                pendingFocus.current = null;
                                focusSchedule(node);
                              } else {
                                pendingFocus.current = node.id;
                                setSelectedNodeId(node.id);
                              }
                            }}
                          >
                            {node.kind !== "custom" && <span
                              className="routes-item-icon"
                              style={!isHiddenNode && !isPhotoNode && node.color ? { borderColor: node.color, color: node.color } : undefined}
                              aria-hidden="true"
                            >
                              {isHiddenNode ? (
                                <EyeOff size={12} />
                              ) : isPhotoNode ? (
                                node.photoCue?.mode === "hide" ? (
                                  <ImageOff size={13} />
                                ) : photoThumb ? (
                                  <img className="routes-photo-thumb" src={photoThumb.dataUrl} alt="" />
                                ) : (
                                  <ImageIcon size={13} />
                                )
                              ) : (
                                <span className="routes-dot-glyph" style={{ background: stop?.isHomeRegion ? "#94a3b8" : node.color }} />
                              )}
                            </span>}

                            <div className="routes-item-body">
                              <div className="routes-item-title">
                                <strong>{node.label}</strong>
                                {isVisitNode && stop?.subIds.some(id => visitsById.get(id)?.hasMedia) && (
                                  <span className="routes-media-badge" data-present="true">
                                    {L("미디어", "Media")}
                                  </span>
                                )}
                                {isHiddenNode && <span className="routes-kind-pill is-muted">{L("숨김", "Hidden")}</span>}
                                {!isHiddenNode && stop?.isHomeRegion && <span className="routes-kind-pill is-muted">{L("통계만", "Stats")}</span>}
                                {!isHiddenNode && stop?.isOverseas && <span className="routes-iata-pill">{stop.cc}</span>}
                                {node.kind === "custom" && node.customStop && (
                                  <span className="routes-kind-pill">
                                    {node.customStop.kind === "airport" ? L("공항", "Airport") : node.customStop.kind === "stay" ? L("숙소", "Stay") : node.customStop.kind === "home" ? L("시작점", "Start") : L("경유", "Stop")}
                                  </span>
                                )}
                                {isPhotoNode && node.photoCue && (
                                  <span className={node.photoCue.mode === "hide" ? "routes-kind-pill is-muted" : "routes-kind-pill is-photo"}>
                                    {node.photoCue.mode === "hide" ? L("사진 숨김", "Hide photo") : L("사진", "Photo")}
                                  </span>
                                )}
                              </div>

                              {stop && (
                                <div className="routes-item-meta">
                                  <span>{formatDateRange(stop.startDate, stop.endDate)}</span>
                                  {stop.isOverseas ? (
                                    <span>
                                      {isKo
                                        ? `${stop.speciesCount}종 · 체크리스트 ${stop.checklistCount}건`
                                        : `${stop.speciesCount} species · ${stop.checklistCount} ${stop.checklistCount === 1 ? "checklist" : "checklists"}`}
                                    </span>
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
                              {insertId && stopIdx !== undefined && (
                                <div className="routes-group-actions">
                                  {addButton}
                                  {isLinkedBlock ? (
                                    node.transitionKey && (
                                      <button type="button" className="routes-mini-btn plain routes-icon-action routes-split-after-btn"
                                        title={L("이 일정과 다음 일정 사이에서 그룹 나누기", "Cut the group between this stop and the next")}
                                        aria-label={L("이 일정과 다음 일정 사이에서 그룹 나누기", "Cut the group between this stop and the next")}
                                        onClick={() => handleUnlinkTransitions([node])}>
                                        <Scissors size={17} aria-hidden="true" />
                                      </button>
                                    )
                                  ) : (
                                    <button type="button"
                                      className={`routes-mini-btn ${isGroupStart ? "is-active" : "plain"} routes-icon-action routes-group-bracket ${canEndGroup ? "routes-group-end" : isGroupStart ? "routes-group-cancel" : "routes-group-start"}`}
                                      title={groupLabel} aria-label={groupLabel} aria-pressed={isGroupStart}
                                      disabled={!canEndGroup && stopIdx === schedule.length - 1}
                                      onClick={() => canEndGroup ? handleGroupSelectedRange(stopIdx) : setGroupStartId(isGroupStart ? null : insertId)}>
                                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d={canEndGroup ? "M3 7v6h14V7" : "M3 13V7h14v6"} />
                                      </svg>
                                    </button>
                                  )}
                                  {stop ? (
                                    <button
                                      type="button"
                                      className="routes-mini-btn plain routes-icon-action"
                                      title={L("경로에서 숨기기", "Hide from route")}
                                      aria-label={L("경로에서 숨기기", "Hide from route")}
                                      onClick={() => handleHideStop(stop.subIds)}
                                    >
                                      <EyeOff size={18} />
                                    </button>
                                  ) : node.customStop && (
                                    <button
                                      type="button"
                                      className="routes-mini-btn plain routes-icon-action"
                                      title={L("삭제", "Delete")} aria-label={L("삭제", "Delete")}
                                      onClick={() =>
                                        setEdits(prev => ({
                                          ...prev,
                                          customStops: prev.customStops.filter(s => s.id !== node.customStop!.id),
                                          photoCues: prev.photoCues?.filter(c => c.afterStopId !== node.customStop!.id),
                                        }))
                                      }
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  )}
                                </div>
                              )}
                              {isPhotoNode && node.photoCue && (
                                <button
                                  type="button"
                                  className="routes-mini-btn plain routes-icon-action"
                                  title={L("삭제", "Delete")}
                                  aria-label={L("삭제", "Delete")}
                                  onClick={() => handleDeletePhotoCue(node.photoCue!)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>

                          {insertId && renderMotionRow(insertId)}
                          {isInsertOpen && insertDraft && (
                            <div className="routes-insert-card">
                              {renderInsertMenu(insertDraft, stop ?? story.stops.find(s => s.id === insertDraft.afterStopId), node.customStop)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right pane: Preview + Map */}
        <div className="routes-map-pane" ref={previewRef}
          data-controls={controlsVisible || undefined}
          onPointerDown={revealControls} onPointerMove={e => { if (e.pointerType === "mouse") revealControls(); }}
          onKeyDown={revealControls}>
          <div className="routes-stage-wrap" ref={stageRef}>
            <div
              className="routes-phone-frame"
              data-aspect={aspectRatio}
              style={
                {
                  "--routes-aspect": aspectSpec.cssRatio,
                  "--routes-aspect-num": String(aspectSpec.ratioNum),
                  "--routes-log-width": aspectSpec.logW + "px",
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
                    // Reserve vertical touch gestures for scrolling the preview.
                    const scrollableTouch = e.pointerType === "touch" && stageRef.current?.hasAttribute("data-scroll");
                    if (scrollableTouch && Math.abs(e.clientX - drag.startX) <= Math.abs(e.clientY - drag.startY)) return;
                    const cur = globeCamRef.current;
                    const degPerPx = Math.max(0.015, Math.min(0.42, (cur.camD - 1) * 0.22 + 0.015));
                    cur.lon = normalizeLon(cur.lon - dx * degPerPx);
                    if (!scrollableTouch) cur.lat = Math.max(-85, Math.min(85, cur.lat + dy * degPerPx));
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

              <canvas ref={overlayRef} className="routes-overlay"
                width={aspectSpec.desktopW} height={aspectSpec.desktopH}
                aria-label={L("경로 정보와 누적 통계", "Route information and cumulative statistics")} />

              {/* Optional preview-only Instagram Reels safe-zone guide (9:16 only) */}
              {!fullscreen && reelsGuide && aspectRatio === "9:16" && (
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

              {!fullscreen && reelsGuide && aspectRatio === "9:16" && playbackPlan && finaleFadeU < 0.99 && [
                { id: "info", box: hudBox, move: moveHud, reset: setHudPosition,
                  label: L("정보 박스 이동 · 드래그 또는 방향키", "Move info box by dragging or using arrow keys") },
                { id: "photo", box: photoBox, move: movePhoto, reset: setPhotoPosition,
                  label: L("사진 이동 · 드래그 또는 방향키", "Move photo by dragging or using arrow keys") },
              ].map(({ id, box, move, reset, label }) => (
                <button
                  key={id}
                  type="button"
                  className="routes-hud-drag"
                  aria-label={label}
                  title={L("드래그로 이동 · 두 번 클릭해 원위치", "Drag to move · Double-click to reset")}
                  style={{
                    left: (100 * box.x / aspectSpec.logW) + "%",
                    top: (100 * box.y / aspectSpec.logH) + "%",
                    width: (100 * box.width / aspectSpec.logW) + "%",
                    height: (100 * box.height / aspectSpec.logH) + "%",
                  }}
                  onPointerDown={e => {
                    if (!e.isPrimary || e.button !== 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    hudDrag.current = { pointer: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setPlaying(false);
                  }}
                  onPointerMove={e => {
                    const drag = hudDrag.current;
                    const stage = stageRef.current;
                    if (!drag || drag.pointer !== e.pointerId || !stage || !overlayRef.current) return;
                    const viewport = stage.getBoundingClientRect();
                    if (e.clientY < viewport.top + 30) stage.scrollTop -= 10;
                    if (e.clientY > viewport.bottom - 30) stage.scrollTop += 10;
                    const rect = overlayRef.current.getBoundingClientRect();
                    move((e.clientX - rect.left - drag.dx) * aspectSpec.logW / rect.width,
                      (e.clientY - rect.top - drag.dy) * aspectSpec.logH / rect.height);
                  }}
                  onLostPointerCapture={() => { hudDrag.current = null; }}
                  onDoubleClick={() => reset(undefined)}
                  onKeyDown={e => {
                    const step = e.shiftKey ? 10 : 1;
                    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
                    const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
                    if (!dx && !dy) return;
                    e.preventDefault();
                    move(box.x + dx, box.y + dy);
                  }}
                >
                  {id === "photo" && !photoImage && <span className="routes-photo-placeholder">{L("사진", "Photo")}</span>}
                  <Move size={16} aria-hidden="true" />
                </button>
              ))}

              {pickTarget && (
                <div className="routes-pick-banner" role="status">
                  <Crosshair size={14} />
                  <span>{isKo ? `지도에서 [${pickLabel}] 클릭` : `Click [${pickLabel}]`}</span>
                  <button type="button" onClick={() => { setPickTarget(null); setMobilePane("list"); }}>
                    {L("취소", "Cancel")}
                  </button>
                </div>
              )}

            </div>
          </div>
          <div className="routes-preview-controls">
            {/* Preview playback bar */}
            {generated && playbackPlan && (
              <div className="routes-player-bar">
                <button
                  type="button"
                  className="routes-mini-btn routes-duration-btn"
                  aria-haspopup="dialog"
                  title={L("영상 길이 설정", "Video duration")}
                  disabled={!!videoState}
                  onClick={() => { setPlaying(false); setVideoModalOpen(true); }}
                >
                  <Film size={13} />
                  {videoDurationSec}{L("초", "s")}
                </button>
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
              </div>
            )}
            <div className="routes-map-controls">
              {aspectRatio === "9:16" && (
                <button
                  type="button"
                  className="tab-icon-btn"
                  title={reelsGuide ? L("릴스 가이드 숨기기", "Hide Reels guide") : L("인스타 릴스 안전 영역 가이드", "Instagram Reels safe-zone guide")}
                  aria-label={reelsGuide ? L("릴스 가이드 숨기기", "Hide Reels guide") : L("인스타 릴스 안전 영역 가이드", "Instagram Reels safe-zone guide")}
                  aria-pressed={reelsGuide}
                  onClick={() => {
                    if (!reelsGuide) {
                      setPlaying(false);
                      if (finaleFadeU > 0) setPlayMs(null);
                    }
                    setReelsGuide(v => !v);
                  }}
                >
                  <Frame size={16} />
                </button>
              )}
              {reelsGuide && aspectRatio === "9:16" && (hudPosition || photoPosition) && (
                <button type="button" className="tab-icon-btn"
                  title={L("정보 박스와 사진 위치 초기화", "Reset info box and photo positions")}
                  aria-label={L("정보 박스와 사진 위치 초기화", "Reset info box and photo positions")}
                  onClick={() => { setHudPosition(undefined); setPhotoPosition(undefined); }}>
                  <RotateCcw size={16} />
                </button>
              )}
              <button
                type="button"
                className="tab-icon-btn"
                title={L("전체 경로 보기", "Show full route")}
                aria-label={L("전체 경로 보기", "Show full route")}
                onClick={() => {
                  if (playPrepAbortRef.current) {
                    playPrepAbortRef.current.cancelled = true;
                    playPrepAbortRef.current = null;
                    setPlayPrepProgress(null);
                  }
                  setPlaying(false);
                  setPlayMs(null);
                  requestAnimationFrame(fitView);
                }}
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

      {shareFile && <RouteShareDialog file={shareFile} onClose={() => setShareFile(null)} />}
      <VideoDurationDialog
        open={videoModalOpen}
        title={L("영상 길이 설정", "Video duration")}
        speciesCount={eventCountForVideo}
        durationSec={videoDurationSec}
        itemUnitKo="구간"
        itemUnitEn="legs"
        maxSec={120}
        presets={ROUTE_DURATION_PRESETS}
        onDurationChange={setVideoDurationSec}
        onClose={() => setVideoModalOpen(false)}
      />
    </div>
  );
}
