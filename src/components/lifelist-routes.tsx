import { updateRouteHistory } from "../lib/route-history";
import { countUsage } from "../lib/usage";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Share2,
  Scissors,
  Focus,
  Frame,
  Move,
  Globe,
  Image as ImageIcon,
  ImageOff,
  ImagePlus,
  List,
  Map as MapIcon,
  MapPin,
  MapPinPlus,
  Maximize2,
  Minimize2,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Settings,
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
import type { ChecklistVisit, LifeListEntry } from "../lib/life-list";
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
  photoCueIds,
  photoCueItems,
  ROUTE_GROUP_SPEED_MAX,
  ROUTE_GROUP_SPEED_MIN,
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
  type RoutePhotoItem,
  type RoutePhotoLayout,
  type StoryNode,
} from "../lib/route-engine";
import {
  buildMediaSpeciesIndex,
  collageDefaultCaption,
  deleteRoutePhoto,
  loadAllRoutePhotos,
  nextAutoCaption,
  prepareRoutePhoto,
  composeRoutePhotos,
  photoParts,
  resolveMediaSpeciesLabel,
  saveRoutePhoto,
  type CollageTwoUpMode,
  type SpeciesLookupFn,
  type StoredRoutePhoto,
} from "../lib/route-photos";
import {
  draftFileName,
  parseRouteDraft,
  serializeRouteDraft,
} from "../lib/route-draft";
import { resolveRegionForChecklist } from "../lib/regions-kr";
import {
  exportRouteVideo,
  prewarmLeafletTilesForPlan,
  ROUTE_ASPECT_PRESETS,
  ROUTE_DOT_BASE,
  computeRouteSafeFrame,
  drawRouteOverlay,
  routeHudBounds,
  routePhotoAreaBounds,
  routeWidescreenPhotoBoxes,
  type HudPosition,
  ROUTE_FONT_PRESETS,
  ROUTE_HUD_WIDTH_MAX,
  ROUTE_HUD_WIDTH_MIN,
  ROUTE_LINE_BASE,
  ROUTE_PHOTO_SCALE_MAX,
  ROUTE_PHOTO_SCALE_MIN,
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
import { triggerBlobDownload, type VideoAbortHandle } from "../lib/video-export";
import { RoutePlaceSearch } from "./route-place-search";
import { RoutePhotoPicker } from "./route-photo-picker";
import { RouteShareDialog } from "./route-share-dialog";
import { VideoDurationDialog } from "./video-duration-dialog";

// Detailed country/region breakdown HUD is kept in code and hidden so the 9:16 map stays clean and wide.
const SHOW_DETAILED_STATS_HUD = false;
const ROUTE_DURATION_PRESETS = [10, 15, 20, 30, 45, 60];
const ROUTE_GROUP_COLOR_PRESETS = [
  "#38bdf8",
  "#fb7185",
  "#f59e0b",
  "#34d399",
  "#a78bfa",
  "#22d3ee",
  "#f97316",
  "#facc15",
] as const;
const ROUTE_GROUP_SPEED_PRESETS = [25, 50, 100, 200, 300, 500] as const;

type PickTarget =
  | { kind: "home" }
  | { kind: "new-stop"; afterStopId: string; stopKind: CustomStopKind; label: string }
  | { kind: "edit-stop"; stopId: string; label: string };

const MAX_SINGLE_PHOTOS = 4;

type SinglePhotoDraftItem = {
  photo: StoredRoutePhoto;
  caption: string;
};

type InsertDraft = {
  afterStopId: string;
  editingStopId?: string;
  stopKind?: "airport" | "photo" | "home";
  label: string;
  autoCaption?: string;
  photoShow?: boolean;
  photoLayout?: RoutePhotoLayout;
  collageTwoUp?: CollageTwoUpMode;
  singleItems?: SinglePhotoDraftItem[];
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

function formatDateRange(start: string, end: string): string {
  return start === end ? start : `${start} ~ ${end}`;
}

const ASPECT_IDS = Object.keys(ROUTE_ASPECT_PRESETS) as RouteAspectId[];

function isValidHudPosition(v: unknown): v is HudPosition {
  return !!v && typeof v === "object" && "x" in v && "y" in v && Number.isFinite(v.x) && Number.isFinite(v.y);
}

function overlayPosKey(aspect: RouteAspectId, legacyKey: string, prefix: string): string {
  return aspect === "9:16" ? legacyKey : `${prefix}.${aspect}`;
}

function useOverlayPosition(aspect: RouteAspectId, legacyKey: string, prefix: string) {
  const [positions, setPositions] = useState<Partial<Record<RouteAspectId, HudPosition>>>(() => {
    const map: Partial<Record<RouteAspectId, HudPosition>> = {};
    for (const id of ASPECT_IDS) {
      const loaded = loadPref<HudPosition | undefined>(
        overlayPosKey(id, legacyKey, prefix),
        undefined,
        isValidHudPosition,
      );
      if (loaded) map[id] = loaded;
    }
    return map;
  });

  const setForAspect = useCallback(
    (targetAspect: RouteAspectId, value: HudPosition | undefined) => {
      savePref(overlayPosKey(targetAspect, legacyKey, prefix), value ?? null);
      setPositions(prev => {
        if (value === undefined) {
          if (!(targetAspect in prev)) return prev;
          const next = { ...prev };
          delete next[targetAspect];
          return next;
        }
        return { ...prev, [targetAspect]: value };
      });
    },
    [legacyKey, prefix],
  );

  const setCurrent = useCallback(
    (value: HudPosition | undefined) => setForAspect(aspect, value),
    [aspect, setForAspect],
  );

  return [positions[aspect], setCurrent, setForAspect] as const;
}

export default function LifeListRoutes({
  checklists,
  filteredChecklists,
  entries,
  countryEntries,
  dictionary,
  isFullExport,
  country,
  year,
  onUploadFile,
}: {
  checklists?: ChecklistVisit[];
  filteredChecklists: ChecklistVisit[];
  entries?: LifeListEntry[];
  countryEntries?: LifeListEntry[];
  dictionary?: { lookup: SpeciesLookupFn };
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
  const [editingBlockKey, setEditingBlockKey] = useState<string | null>(null);
  const [speedEditorBlockKey, setSpeedEditorBlockKey] = useState<string | null>(null);
  const [pendingHide, setPendingHide] = useState<{ label: string; subIds?: string[]; customStopId?: string } | null>(null);
  const [pendingUnblock, setPendingUnblock] = useState<{ count: number; nodes: StoryNode[] } | null>(null);
  const [pendingMerge, setPendingMerge] = useState<{ firstNodes: StoryNode[]; secondNodes: StoryNode[]; count: number } | null>(null);
  const [pendingPhotoSavePrompt, setPendingPhotoSavePrompt] = useState(false);
  const hideDialogRef = useRef<HTMLDialogElement>(null);
  const unblockDialogRef = useRef<HTMLDialogElement>(null);
  const mergeDialogRef = useRef<HTMLDialogElement>(null);
  const photoSaveDialogRef = useRef<HTMLDialogElement>(null);
  const [scrollNodeId, setScrollNodeId] = useState<{ id: string; seq: number } | null>(null);
  const [pickTarget, setPickTarget] = useState<PickTarget | null>(null);
  const [beforeFirstOpen, setBeforeFirstOpen] = useState(false);
  const [insertDraft, setInsertDraft] = useState<InsertDraft | null>(null);
  const [routePhotos, setRoutePhotos] = useState<Record<string, StoredRoutePhoto>>({});
  const previousCues = useRef(edits.photoCues);
  const photoWrites = useRef(Promise.resolve());
  const [homeMenu, setHomeMenu] = useState<"actions" | "records" | null>(null);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [draftNotice, setDraftNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [lazyLookup, setLazyLookup] = useState<SpeciesLookupFn | undefined>(() => dictionary?.lookup);
  const homeMenuRef = useRef<HTMLDivElement>(null);
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const draftInputRef = useRef<HTMLInputElement>(null);
  const taxonomyPromiseRef = useRef<Promise<SpeciesLookupFn | undefined> | null>(null);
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
  const [photoScale, setPhotoScale] = useState(() =>
    loadNumberPref("routes.photoScale", 1, ROUTE_PHOTO_SCALE_MIN, ROUTE_PHOTO_SCALE_MAX),
  );
  const [hudWidthScale, setHudWidthScale] = useState(() =>
    loadNumberPref("routes.hudWidthScale", 1, ROUTE_HUD_WIDTH_MIN, ROUTE_HUD_WIDTH_MAX),
  );
  const [fontScale, setFontScale] = useState(() => loadNumberPref("routes.fontScale.v2", 1, 0.7, 1.8));
  const baseDotScale = Math.max(0.3, Math.min(2.5, dotScale * ROUTE_DOT_BASE));
  const baseLineScale = Math.max(0.3, Math.min(2.5, lineScale * ROUTE_LINE_BASE));

  const [hudInset, setHudInset] = useState(() => Math.round(loadNumberPref("routes.hudInset", 16, 0, 30)));
  const [aspectRatio, setAspectRatio] = useState<RouteAspectId>(() =>
    loadPref(
      "routes.aspectRatio",
      "9:16",
      (v): v is RouteAspectId => typeof v === "string" && v in ROUTE_ASPECT_PRESETS,
    ),
  );
  const [hudPosition, setHudPosition, setHudPositionForAspect] = useOverlayPosition(
    aspectRatio,
    "routes.reelsHud",
    "routes.hudPos",
  );
  const [photoPosition, setPhotoPosition, setPhotoPositionForAspect] = useOverlayPosition(
    aspectRatio,
    "routes.reelsPhoto",
    "routes.photoPos",
  );
  const [photoLeftPosition, setPhotoLeftPosition, setPhotoLeftPositionForAspect] = useOverlayPosition(
    aspectRatio,
    "routes.reelsPhotoLeft",
    "routes.photoLeftPos",
  );
  const [fontPreset, setFontPreset] = useState<RouteFontPresetId>(() =>
    loadPref(
      "routes.fontPreset",
      "source",
      (v): v is RouteFontPresetId => typeof v === "string" && v in ROUTE_FONT_PRESETS,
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

  const activeLookup = dictionary?.lookup ?? lazyLookup;
  const ensureTaxonomyLookup = useCallback(async (): Promise<SpeciesLookupFn | undefined> => {
    if (dictionary?.lookup) return dictionary.lookup;
    if (lazyLookup) return lazyLookup;
    if (!taxonomyPromiseRef.current) {
      taxonomyPromiseRef.current = import("bird-taxonomy/lookup")
        .then(mod => {
          setLazyLookup(() => mod.lookup);
          return mod.lookup;
        })
        .catch(() => undefined);
    }
    return taxonomyPromiseRef.current;
  }, [dictionary?.lookup, lazyLookup]);

  useEffect(() => {
    if (insertDraft?.stopKind === "photo" && !activeLookup) {
      void ensureTaxonomyLookup();
    }
  }, [insertDraft?.stopKind, activeLookup, ensureTaxonomyLookup]);

  useEffect(() => {
    if (!draftNotice) return;
    const timer = window.setTimeout(() => setDraftNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [draftNotice]);

  const mediaSpeciesIndex = useMemo(
    () => buildMediaSpeciesIndex(checklists, entries, countryEntries),
    [checklists, entries, countryEntries],
  );

  const getPhotoLabel = useCallback(
    (mediaId: string) => resolveMediaSpeciesLabel(mediaSpeciesIndex.get(mediaId), lang, activeLookup) || undefined,
    [mediaSpeciesIndex, lang, activeLookup],
  );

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
    const ids = (cues: RouteEdits["photoCues"]) => new Set((cues ?? []).flatMap(cue => photoCueIds(cue)));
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
      for (const cue of snapshot.photoCues ?? []) {
        for (const id of photoCueIds(cue)) retained.add(id);
      }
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
    savePref("routes.photoScale", photoScale);
  }, [photoScale]);

  useEffect(() => {
    savePref("routes.hudWidthScale", hudWidthScale);
  }, [hudWidthScale]);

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
  const hudBox = routeHudBounds(aspectSpec, hudInset, fontScale, hudPosition, hudWidthScale);
  const moveHud = (x: number, y: number) => {
    const next = routeHudBounds(aspectSpec, hudInset, fontScale, { x, y }, hudWidthScale);
    setHudPosition({ x: next.x, y: next.y });
  };
  const hudDrag = useRef<{ pointer: number; dx: number; dy: number } | null>(null);
  const hudResize = useRef<{
    pointer: number;
    side: "left" | "right";
    startClientX: number;
    startWidth: number;
    startX: number;
    startY: number;
    baseWidth: number;
    hadPosition: boolean;
  } | null>(null);
  const photoResize = useRef<{ pointer: number; startX: number; startY: number; startScale: number; boxW: number; boxH: number } | null>(null);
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

  const routeSafeFrame = useMemo(
    () =>
      computeRouteSafeFrame({
        aspect: aspectSpec,
        hudInset,
        fontScale,
        fontPreset,
        hudPosition,
        hudWidthScale,
        photoPosition,
        photoLeftPosition,
        photoScale,
        story: generated,
        routePhotos,
      }),
    [aspectSpec, hudInset, fontScale, fontPreset, hudPosition, hudWidthScale, photoPosition, photoLeftPosition, photoScale, generated, routePhotos],
  );

  const playbackPlan = useMemo(
    () =>
      generated.events.length
        ? buildPlaybackPlan(generated, edits.home, videoDurationSec, aspectSpec.logW, aspectSpec.logH, detailMode, routeSafeFrame)
        : null,
    [generated, edits.home, videoDurationSec, aspectSpec.logW, aspectSpec.logH, detailMode, routeSafeFrame],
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

  // Continuous requestAnimationFrame playback loop (capped ~40fps to avoid excessive 120Hz ProMotion churn)
  useEffect(() => {
    if (!playing || !playbackPlan) return;
    playStartWallRef.current = performance.now();
    playStartOffsetRef.current = playMs !== null && playMs < playbackPlan.totalMs ? playMs : 0;
    let lastEmit = 0;

    const tick = (now: number) => {
      const nextMs = playStartOffsetRef.current + (now - playStartWallRef.current);
      if (nextMs >= playbackPlan.totalMs) {
        setPlayMs(playbackPlan.totalMs);
        setPlaying(false);
        return;
      }
      if (lastEmit === 0 || now - lastEmit >= 24) {
        lastEmit = now;
        setPlayMs(nextMs);
      }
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

  const activePhotoCueId = photo?.cueId ?? null;
  const activePhotoId = photo?.photoId ?? "";
  const activePhotoCaption = photo?.caption;
  const activePhotoRawItems = photo?.items;
  const activePhotoItems = useMemo(
    () =>
      activePhotoCueId
        ? activePhotoRawItems?.length
          ? activePhotoRawItems
          : activePhotoId
            ? [{ photoId: activePhotoId, caption: activePhotoCaption }]
            : []
        : [],
    [activePhotoCueId, activePhotoId, activePhotoCaption, activePhotoRawItems],
  );
  const activePhotoSources = useMemo(() => {
    const sources: { id: string; url: string }[] = [];
    const seen = new Set<string>();
    for (const item of activePhotoItems) {
      const stored = routePhotos[item.photoId];
      if (stored?.dataUrl && !seen.has(item.photoId)) {
        seen.add(item.photoId);
        sources.push({ id: item.photoId, url: stored.dataUrl });
      }
      if (aspectRatio === "16:9" && activePhotoItems.length === 1 && stored?.parts && stored.parts.length >= 2) {
        for (const part of stored.parts) {
          if (part.id && part.dataUrl && !seen.has(part.id)) {
            seen.add(part.id);
            sources.push({ id: part.id, url: part.dataUrl });
          }
        }
      }
    }
    return sources;
  }, [activePhotoItems, routePhotos, aspectRatio]);
  const [loadedPhotoImages, setLoadedPhotoImages] = useState<Record<string, HTMLImageElement>>({});
  useEffect(() => {
    if (!activePhotoSources.length) return;
    let cancelled = false;
    const loaders: HTMLImageElement[] = [];
    for (const { id, url } of activePhotoSources) {
      if (loadedPhotoImages[id]?.src === url) continue;
      const image = new Image();
      loaders.push(image);
      image.onload = () => {
        if (cancelled) return;
        setLoadedPhotoImages(current => (current[id]?.src === url ? current : { ...current, [id]: image }));
      };
      image.src = url;
    }
    return () => {
      cancelled = true;
      for (const img of loaders) img.onload = null;
    };
  }, [activePhotoSources, loadedPhotoImages]);

  const activePhotoImages = useMemo(() => {
    const map: Record<string, HTMLImageElement> = {};
    for (const { id, url } of activePhotoSources) {
      const img = loadedPhotoImages[id];
      if (img && img.src === url) map[id] = img;
    }
    return map;
  }, [activePhotoSources, loadedPhotoImages]);
  const activeCollagePartIds = useMemo(() => {
    const map: Record<string, string[]> = {};
    if (aspectRatio !== "16:9" || activePhotoItems.length !== 1) return map;
    const id = activePhotoItems[0].photoId;
    const parts = routePhotos[id]?.parts;
    if (parts && parts.length >= 2) {
      map[id] = parts.map(p => p.id);
    }
    return map;
  }, [aspectRatio, activePhotoItems, routePhotos]);
  const hasActivePhotoImage = Object.keys(activePhotoImages).length > 0;
  const isWidescreen = aspectRatio === "16:9";
  const widescreenBoxes = isWidescreen
    ? routeWidescreenPhotoBoxes(aspectSpec, hudInset, photoPosition, photoLeftPosition, photoScale)
    : null;
  const photoBox = widescreenBoxes
    ? widescreenBoxes.right
    : routePhotoAreaBounds(aspectSpec, hudInset, photoPosition, photoScale);
  const photoLeftBox = widescreenBoxes?.left ?? null;
  const movePhoto = (x: number, y: number) => {
    const next = isWidescreen
      ? routeWidescreenPhotoBoxes(aspectSpec, hudInset, { x, y }, photoLeftPosition, photoScale).right
      : routePhotoAreaBounds(aspectSpec, hudInset, { x, y }, photoScale);
    setPhotoPosition({ x: next.x, y: next.y });
  };
  const movePhotoLeft = (x: number, y: number) => {
    const next = routeWidescreenPhotoBoxes(aspectSpec, hudInset, photoPosition, { x, y }, photoScale).left;
    setPhotoLeftPosition({ x: next.x, y: next.y });
  };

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
      fontPreset, fontScale, hudInset, hudPosition, hudWidthScale, photoPosition, photoLeftPosition, photoScale, mapStyle, isKo, photo,
      photoImages: activePhotoImages,
      collagePartIds: activeCollagePartIds,
    });
  }, [playbackPlan, generated, activeUpToIdx, hudStats, displayedKm, finaleFadeU, aspectSpec,
      fontPreset, fontScale, hudInset, hudPosition, hudWidthScale, photoPosition, photoLeftPosition, photoScale, mapStyle, isKo, photo, activePhotoImages, activeCollagePartIds, fontRevision]);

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

  const isPhotoDraftDirty = useMemo(() => {
    if (!insertDraft || insertDraft.stopKind !== "photo") return false;
    if (!insertDraft.editingCueId) {
      return (insertDraft.singleItems?.length ?? 0) > 0 || Boolean(insertDraft.pendingPhoto);
    }
    const orig = edits.photoCues?.find(c => c.id === insertDraft.editingCueId);
    if (!orig) return true;
    const origPrimary = orig.photoId ? routePhotos[orig.photoId] : undefined;
    const origLayout: RoutePhotoLayout =
      orig.layout ?? (origPrimary?.parts && origPrimary.parts.length >= 2 ? "collage" : "single");
    const curLayout: RoutePhotoLayout = insertDraft.photoLayout ?? "single";
    if (origLayout !== curLayout) return true;
    if (curLayout === "single") {
      const origItems = photoCueItems(orig);
      const curItems = insertDraft.singleItems ?? [];
      if (origItems.length !== curItems.length) return true;
      for (let i = 0; i < origItems.length; i++) {
        if (origItems[i].photoId !== curItems[i].photo.id) return true;
        if ((origItems[i].caption ?? "").trim() !== curItems[i].caption.trim()) return true;
      }
      return false;
    }
    if (insertDraft.pendingPhoto?.id !== orig.photoId) return true;
    if (insertDraft.label.trim() !== (orig.caption ?? "").trim()) return true;
    return false;
  }, [insertDraft, edits.photoCues, routePhotos]);

  const canSavePhotoDraft = Boolean(
    insertDraft &&
      insertDraft.stopKind === "photo" &&
      !insertDraft.photoBusy &&
      ((insertDraft.photoLayout ?? "single") === "single"
        ? (insertDraft.singleItems?.length ?? 0) > 0
        : Boolean(insertDraft.pendingPhoto)),
  );

  useEffect(() => {
    if (!editingBlockKey || speedEditorBlockKey !== editingBlockKey) {
      setSpeedEditorBlockKey(null);
    }
  }, [editingBlockKey, speedEditorBlockKey]);

  useEffect(() => {
    const el = photoSaveDialogRef.current;
    if (!el) return;
    if (pendingPhotoSavePrompt && !el.open) el.showModal();
    else if (!pendingPhotoSavePrompt && el.open) el.close();
  }, [pendingPhotoSavePrompt]);

  useEffect(() => {
    if (!isPhotoDraftDirty || pendingPhotoSavePrompt) return;
    const guardOutside = (e: Event) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".routes-insert-card.is-photo-card, dialog")) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingPhotoSavePrompt(true);
    };
    document.addEventListener("mousedown", guardOutside, true);
    document.addEventListener("click", guardOutside, true);
    return () => {
      document.removeEventListener("mousedown", guardOutside, true);
      document.removeEventListener("click", guardOutside, true);
    };
  }, [isPhotoDraftDirty, pendingPhotoSavePrompt]);

  useEffect(() => {
    const el = styleDialogRef.current;
    if (!el) return;
    if (styleModalOpen && !el.open) el.showModal();
    else if (!styleModalOpen && el.open) el.close();
  }, [styleModalOpen]);

  useEffect(() => {
    const el = hideDialogRef.current;
    if (!el) return;
    if (pendingHide && !el.open) el.showModal();
    else if (!pendingHide && el.open) el.close();
  }, [pendingHide]);

  useEffect(() => {
    const el = unblockDialogRef.current;
    if (!el) return;
    if (pendingUnblock && !el.open) el.showModal();
    else if (!pendingUnblock && el.open) el.close();
  }, [pendingUnblock]);

  useEffect(() => {
    const el = mergeDialogRef.current;
    if (!el) return;
    if (pendingMerge && !el.open) el.showModal();
    else if (!pendingMerge && el.open) el.close();
  }, [pendingMerge]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (fullscreen) {
          if (!document.fullscreenElement) setFullscreen(false);
          return;
        }
        if (styleModalOpen || videoModalOpen || shareFile || pendingHide || pendingUnblock || pendingMerge || pendingPhotoSavePrompt) return;
        if (insertDraft?.stopKind === "photo") {
          if (isPhotoDraftDirty) setPendingPhotoSavePrompt(true);
          else setInsertDraft(null);
          return;
        }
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
        if (editingBlockKey) {
          setEditingBlockKey(null);
          return;
        }
        if (beforeFirstOpen) {
          setBeforeFirstOpen(false);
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
      if (editingBlockKey && !(target instanceof Element && target.closest(".routes-trip-group-bar, .routes-trip-group-tools, .routes-split-preview"))) {
        setEditingBlockKey(null);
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
  }, [fullscreen, pickTarget, editingBlockKey, pendingHide, pendingUnblock, pendingPhotoSavePrompt, insertDraft, isPhotoDraftDirty, beforeFirstOpen, homeMenu, showSettingsMenu, styleModalOpen, videoModalOpen, shareFile]);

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
      mapRef.current?.invalidateSize({ animate: false });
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
      preferCanvas: true,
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
    let wasEmpty = mapHostRef.current.clientWidth < 16 || mapHostRef.current.clientHeight < 16;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      const h = entry.contentRect.height;
      if (w < 16 || h < 16) {
        wasEmpty = true;
        return;
      }
      setFrameWidth(w);
      m.invalidateSize({ animate: false });
      if (wasEmpty) {
        wasEmpty = false;
        fitKeyRef.current = "";
      }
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
    const w = canvas?.clientWidth || aspectSpec.logW;
    const h = canvas?.clientHeight || aspectSpec.logH;
    const src = generated ?? story;
    const hasOverseas = src.stops.some(s => s.isOverseas);
    if (playbackPlan && (src.stops.length > 0 || src.nodes.some(n => n.kind === "custom"))) {
      const ov = playbackPlan.staticOverview;
      const capZoom = hasOverseas ? Math.min(ov.zoom, 2.2) : Math.min(ov.zoom, 6.2);
      return {
        lat: ov.lat,
        lon: normalizeLon(ov.pacLon),
        camD: zoomToGlobeDistance(capZoom, ov.lat, w, h),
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
  }, [generated, story, playbackPlan, edits.home, aspectSpec.logW, aspectSpec.logH]);

  const fitView = useCallback((): boolean => {
    if (viewMode === "globe") {
      const canvas = globeCanvasRef.current;
      if (!canvas || canvas.clientWidth < 16 || canvas.clientHeight < 16) return false;
      globeCamRef.current = computeGlobeOverviewCam();
      setGlobeTick(t => t + 1);
      return true;
    }
    const m = mapRef.current;
    if (!m) return false;
    m.invalidateSize({ animate: false });
    const size = m.getSize();
    if (size.x < 16 || size.y < 16) return false;
    const pts: [number, number][] = [];
    const src = generated ?? story;
    for (const s of src.stops) {
      if (s.isHomeRegion) continue;
      pts.push([s.lat, toPacificLon(s.lon)]);
    }
    for (const node of src.nodes) {
      if (node.kind === "custom") pts.push([node.lat, toPacificLon(node.lon)]);
    }
    for (const ev of src.events) {
      if (ev.kind === "arc") {
        for (const pt of ev.coords) pts.push(pt);
      }
    }
    if (edits.home) {
      pts.push([edits.home.lat, toPacificLon(edits.home.lon)]);
    }
    if (!pts.length && edits.home) {
      m.setView([edits.home.lat, toPacificLon(edits.home.lon)], 10, { animate: false });
      return true;
    }
    if (!pts.length) return true;
    const bounds = Leaflet.latLngBounds(pts.map(p => Leaflet.latLng(p[0], p[1])));
    if (bounds.isValid()) {
      const padL = Math.round(routeSafeFrame.left * previewScale);
      const padT = Math.round(routeSafeFrame.top * previewScale);
      const padR = Math.round((aspectSpec.logW - routeSafeFrame.right) * previewScale);
      const padB = Math.round((aspectSpec.logH - routeSafeFrame.bottom) * previewScale);
      const useSafePad =
        size.x - padL - padR >= 48 && size.y - padT - padB >= 48;
      m.fitBounds(bounds, {
        ...(useSafePad
          ? { paddingTopLeft: [padL, padT], paddingBottomRight: [padR, padB] }
          : { padding: [36, 48] }),
        maxZoom: 10,
        animate: false,
      });
    }
    return true;
  }, [viewMode, computeGlobeOverviewCam, generated, story, edits.home, routeSafeFrame, previewScale, aspectSpec.logW, aspectSpec.logH]);

  const fitKeyRef = useRef("");
  useEffect(() => {
    if (playMs !== null) return;
    const key = `${viewMode}|${mobilePane}|${aspectRatio}|${country}|${year}|${story.stops.length}|${routeSafeFrame.left},${routeSafeFrame.top},${routeSafeFrame.right},${routeSafeFrame.bottom}`;
    if (fitKeyRef.current === key) return;
    if (story.stops.length || story.nodes.some(n => n.kind === "custom")) {
      if (fitView()) {
        fitKeyRef.current = key;
      }
    }
  }, [country, year, story.stops.length, viewMode, mobilePane, aspectRatio, frameWidth, fitView, routeSafeFrame, playMs]);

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
      if (stage && stage.scrollHeight > stage.clientHeight && !e.ctrlKey && !pickTarget) return;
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
  }, [viewMode, inPlayback, pickTarget]);

  // A tall frame must scroll even when the pointer starts on the map (unless picking a waypoint).
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const frame = overlayRef.current;
    const map = mapRef.current;
    if (!stage || !frame || !map) return;
    const sync = () => {
      const scroll = !fullscreen && !pickTarget && stage.scrollHeight > stage.clientHeight + 1;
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
  }, [fullscreen, pickTarget]);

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
    if (!canvas) return;
    if (canvas.clientWidth < 16 || canvas.clientHeight < 16) return;
    if (!globeStoreRef.current) globeStoreRef.current = new GlobeTileStore();
    if (!globeRendererRef.current) globeRendererRef.current = new GlobeRenderer();
    const renderer = globeRendererRef.current;
    const store = globeStoreRef.current;

    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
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
          const isSel = selectedNodeId === n.id;
          const cm = Leaflet.circleMarker([n.lat, toPacificLon(n.lon)], {
            radius: Math.max(0.8, (isSel ? 4.2 : 2.6) * effectiveDotScale),
            color: isSel ? "#ffffff" : "rgba(255,255,255,0.78)",
            weight: isSel ? 1.8 : 0.9,
            fillColor: isSel ? "#fbbf24" : n.color ?? "#38bdf8",
            fillOpacity: 0.95,
          });
          cm.bindTooltip(escapeHtml(n.label), { direction: "top", offset: [0, -6] });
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

        if (!done) {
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
    setEditingBlockKey(null);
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
    const planKey = `${mapStyle}|${viewMode}|${detailMode}|${aspectRatio}|${previewScale.toFixed(2)}|${playbackPlan.timedEvents.length}|${playbackPlan.overview.lat.toFixed(2)}|${playbackPlan.overview.pacLon.toFixed(2)}`;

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
            previewScale,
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
        hudWidthScale,
        photoPosition,
        photoLeftPosition,
        photoScale,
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
    const memberIds =
      nodesToUnlink.length > 1
        ? nodesToUnlink
            .map(n =>
              n.kind === "visit"
                ? n.stop?.id
                : n.kind === "custom"
                  ? n.customStop?.id
                  : n.kind === "hidden"
                    ? (n.stop?.id ?? n.customStop?.id)
                    : undefined,
            )
            .filter((id): id is string => Boolean(id))
        : [];
    if (!keys.length && memberIds.length < 2) return;
    setEdits(prev => {
      const next = { ...prev.transitionOverrides };
      for (const { key, isDefaultReturn } of keys) {
        if (isDefaultReturn) delete next[key];
        else next[key] = "home";
      }
      // Also break any links involving hidden stops when ungrouping an entire block
      for (let i = 0; i < memberIds.length - 1; i++) {
        const pairKey = `${memberIds[i]}->${memberIds[i + 1]}`;
        if (!keys.some(k => k.key === pairKey)) {
          next[pairKey] = "home";
        }
      }
      return { ...prev, transitionOverrides: next };
    });
    setEditingBlockKey(null);
  };

  const handleSetGroupColor = (groupNodes: StoryNode[], color: string) => {
    const memberIds = groupNodes
      .map(n =>
        n.kind === "visit"
          ? n.stop?.id
          : n.kind === "custom"
            ? n.customStop?.id
            : n.kind === "hidden"
              ? (n.stop?.id ?? n.customStop?.id)
              : undefined,
      )
      .filter((id): id is string => Boolean(id));
    if (!memberIds.length) return;
    setEdits(prev => {
      const nextColors = { ...(prev.groupColors ?? {}) };
      for (const id of memberIds) delete nextColors[id];
      nextColors[memberIds[0]] = color.toLowerCase();
      return { ...prev, groupColors: nextColors };
    });
  };

  const handleSetGroupSpeed = (groupNodes: StoryNode[], speed: number) => {
    const memberIds = groupNodes
      .map(n =>
        n.kind === "visit"
          ? n.stop?.id
          : n.kind === "custom"
            ? n.customStop?.id
            : n.kind === "hidden"
              ? (n.stop?.id ?? n.customStop?.id)
              : undefined,
      )
      .filter((id): id is string => Boolean(id));
    if (!memberIds.length) return;
    const clamped =
      Math.round(Math.max(ROUTE_GROUP_SPEED_MIN, Math.min(ROUTE_GROUP_SPEED_MAX, speed)) * 100) / 100;
    setEdits(prev => {
      const nextSpeeds = { ...(prev.groupSpeeds ?? {}) };
      for (const id of memberIds) delete nextSpeeds[id];
      if (Math.abs(clamped - 1) >= 0.005) nextSpeeds[memberIds[0]] = clamped;
      return {
        ...prev,
        ...(Object.keys(nextSpeeds).length ? { groupSpeeds: nextSpeeds } : { groupSpeeds: undefined }),
      };
    });
  };

  const visitsById = useMemo(() => new Map(filteredChecklists.map(c => [c.subId, c])), [filteredChecklists]);
  const schedule = useMemo(() => story.nodes.flatMap(n => {
    if (n.kind === "visit" && n.stop) return [n.stop.id];
    if (n.kind === "custom" && n.customStop) return [n.customStop.id];
    return [];
  }), [story.nodes]);
  const stopIndices = useMemo(() => new Map(schedule.map((id, i) => [id, i])), [schedule]);
  useEffect(() => {
    setEditingBlockKey(null);
    setBeforeFirstOpen(false);
  }, [country, year, detailMode]);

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

  const getMergeRange = (firstNodes: StoryNode[], secondNodes: StoryNode[]) => {
    const indicesOf = (nodes: StoryNode[]) =>
      nodes
        .map(n => (n.kind === "visit" ? n.stop?.id : n.kind === "custom" ? n.customStop?.id : undefined))
        .map(id => (id ? stopIndices.get(id) : undefined))
        .filter((idx): idx is number => idx !== undefined);
    const allIndices = [...indicesOf(firstNodes), ...indicesOf(secondNodes)];
    if (allIndices.length < 2) return null;
    const minIdx = Math.min(...allIndices);
    const maxIdx = Math.max(...allIndices);
    if (maxIdx <= minIdx) return null;
    return { minIdx, maxIdx, count: maxIdx - minIdx + 1 };
  };

  const handleMergeGroups = (firstNodes: StoryNode[], secondNodes: StoryNode[]) => {
    const range = getMergeRange(firstNodes, secondNodes);
    if (!range) return;
    setEdits(prev => {
      const next = { ...prev.transitionOverrides };
      for (let i = range.minIdx; i < range.maxIdx; i++) {
        next[`${schedule[i]}->${schedule[i + 1]}`] = "stay";
      }
      return { ...prev, transitionOverrides: next };
    });
    setEditingBlockKey(null);
  };

  const tripGroups = useMemo(() => {
    type TripGroup = {
      key: string;
      tripIndex?: number;
      color?: string;
      speed?: number;
      isHidden?: boolean;
      nodes: StoryNode[];
    };
    const groups: TripGroup[] = [];
    for (const node of story.nodes) {
      // Implicitly returning home between blocks — hide home-start / home-return / home-end filler rows
      if (node.kind === "home-start" || node.kind === "home-return" || node.kind === "home-end") {
        continue;
      }
      if (node.kind === "hidden" && node.tripIndex === undefined) {
        groups.push({ key: node.id, isHidden: true, nodes: [node] });
        continue;
      }
      const prev = groups[groups.length - 1];
      if (prev && !prev.isHidden && prev.tripIndex !== undefined && prev.tripIndex === node.tripIndex) {
        prev.nodes.push(node);
      } else {
        groups.push({
          key: `trip:${node.tripIndex ?? node.id}:${node.id}`,
          tripIndex: node.tripIndex,
          color: node.color,
          speed: node.speed,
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

  const handleHideCustomStop = (stopId: string) => {
    setInsertDraft(d => (d?.afterStopId === stopId || d?.editingStopId === stopId ? null : d));
    setEdits(prev => ({
      ...prev,
      customStops: prev.customStops.map(s => (s.id === stopId ? { ...s, hidden: true } : s)),
    }));
  };

  const handleRestoreStop = (subIds: string[]) => {
    if (!subIds.length) return;
    const target = new Set(subIds);
    setEdits(prev => ({
      ...prev,
      hiddenSubIds: (prev.hiddenSubIds ?? []).filter(id => !target.has(id)),
    }));
  };

  const handleRestoreCustomStop = (stopId: string) => {
    setEdits(prev => ({
      ...prev,
      customStops: prev.customStops.map(s => {
        if (s.id !== stopId) return s;
        const { hidden: _hidden, ...rest } = s;
        return rest;
      }),
    }));
  };

  const handleDeleteCustomStop = (stopId: string) => {
    setInsertDraft(d => (d?.afterStopId === stopId || d?.editingStopId === stopId ? null : d));
    setEdits(prev => ({
      ...prev,
      customStops: prev.customStops.filter(s => s.id !== stopId),
      photoCues: prev.photoCues?.filter(c => c.afterStopId !== stopId),
    }));
  };

  const handleStartPick = (target: PickTarget) => {
    setPickTarget(target);
    if (window.innerWidth < 1000) setMobilePane("map");
  };

  const editPhoto = (cue: RoutePhotoCue) => {
    setInsertDraft(current => {
      if (current?.editingCueId === cue.id) return null;
      const storedPrimary = cue.photoId ? routePhotos[cue.photoId] : undefined;
      const isCollage =
        cue.layout === "collage" ||
        (!cue.layout && Boolean(storedPrimary?.parts && storedPrimary.parts.length >= 2));
      if (isCollage) {
        return {
          afterStopId: cue.afterStopId,
          editingCueId: cue.id,
          stopKind: "photo",
          photoLayout: "collage",
          collageTwoUp: storedPrimary?.collageTwoUp,
          label: cue.caption ?? "",
          photoShow: cue.mode === "show",
          pendingPhoto: storedPrimary,
        };
      }
      const singleItems: SinglePhotoDraftItem[] = photoCueItems(cue)
        .map(item => {
          const photo = routePhotos[item.photoId];
          return photo ? { photo, caption: item.caption ?? "" } : null;
        })
        .filter((item): item is SinglePhotoDraftItem => item !== null)
        .slice(0, MAX_SINGLE_PHOTOS);
      return {
        afterStopId: cue.afterStopId,
        editingCueId: cue.id,
        stopKind: "photo",
        photoLayout: "single",
        label: "",
        photoShow: cue.mode === "show",
        singleItems,
      };
    });
  };

  const fallbackHotspotForTarget = (afterStopId: string): string | undefined => {
    const targetId = afterStopId.replace(/^before:/, "");
    const stop = story.stops.find(s => s.id === targetId);
    if (stop) {
      for (const subId of stop.subIds) {
        const firstVisit = visitsById.get(subId);
        if (firstVisit?.loc) return firstVisit.loc;
      }
      return stop.label;
    }
    const custom = edits.customStops.find(c => c.id === targetId);
    return custom?.label;
  };

  const switchPhotoLayout = async (nextLayout: RoutePhotoLayout) => {
    if (!insertDraft || insertDraft.photoBusy) return;
    const currentLayout = insertDraft.photoLayout ?? "single";
    if (currentLayout === nextLayout) return;
    const request = Symbol();
    setInsertDraft(d => d && { ...d, photoBusy: true, photoRequest: request, photoError: undefined });
    try {
      if (nextLayout === "collage") {
        const parts = (insertDraft.singleItems ?? []).map(item => item.photo);
        const composed = await composeRoutePhotos(parts, insertDraft.collageTwoUp);
        const hotspotDefault = collageDefaultCaption(parts);
        setInsertDraft(d => {
          if (d?.photoRequest !== request) return d;
          const captionState = nextAutoCaption(d.label, d.autoCaption, hotspotDefault);
          return {
            ...d,
            photoLayout: "collage",
            collageTwoUp: composed?.collageTwoUp,
            pendingPhoto: composed,
            singleItems: undefined,
            label: captionState.label,
            autoCaption: captionState.autoCaption,
            photoBusy: false,
          };
        });
      } else {
        const parts = photoParts(insertDraft.pendingPhoto).slice(0, MAX_SINGLE_PHOTOS);
        const lookupFn = parts.some(p => p.mediaId && mediaSpeciesIndex.has(p.mediaId))
          ? await ensureTaxonomyLookup()
          : activeLookup;
        const singleItems: SinglePhotoDraftItem[] = parts.map(photo => ({
          photo,
          caption: photo.mediaId
            ? resolveMediaSpeciesLabel(mediaSpeciesIndex.get(photo.mediaId), lang, lookupFn)
            : "",
        }));
        setInsertDraft(d => {
          if (d?.photoRequest !== request) return d;
          return {
            ...d,
            photoLayout: "single",
            singleItems,
            pendingPhoto: null,
            label: "",
            autoCaption: undefined,
            photoBusy: false,
          };
        });
      }
    } catch {
      setInsertDraft(d => d?.photoRequest === request ? { ...d, photoBusy: false } : d);
    }
  };

  const updatePhotos = async (
    change: File[] | { mediaId: string; hotspot?: string } | { remove: string },
    fallbackHotspot?: string,
  ) => {
    if (!insertDraft || insertDraft.photoBusy) return;
    const layout = insertDraft.photoLayout ?? "single";
    const defaultHotspot = fallbackHotspot || fallbackHotspotForTarget(insertDraft.afterStopId);
    const request = Symbol();
    setInsertDraft(d => d && { ...d, photoBusy: true, photoRequest: request, photoError: undefined });
    try {
      if (layout === "single") {
        let items = [...(insertDraft.singleItems ?? [])];
        if (Array.isArray(change)) {
          const remaining = Math.max(0, MAX_SINGLE_PHOTOS - items.length);
          for (const file of change.slice(0, remaining)) {
            const prepared = await prepareRoutePhoto(file);
            items.push({
              photo: defaultHotspot ? { ...prepared, hotspot: defaultHotspot } : prepared,
              caption: "",
            });
          }
        } else if ("remove" in change) {
          items = items.filter(item => item.photo.id !== change.remove);
        } else if (items.some(item => item.photo.mediaId === change.mediaId)) {
          items = items.filter(item => item.photo.mediaId !== change.mediaId);
        } else if (items.length < MAX_SINGLE_PHOTOS) {
          const response = await fetch(`/api/route-photo?id=${encodeURIComponent(change.mediaId)}`, {
            credentials: "omit", referrerPolicy: "no-referrer",
          });
          if (!response.ok) throw new Error("Photo unavailable");
          const prepared = await prepareRoutePhoto(await response.blob());
          const hotspot = change.hotspot || defaultHotspot;
          const photo: StoredRoutePhoto = {
            ...prepared,
            mediaId: change.mediaId,
            ...(hotspot ? { hotspot } : {}),
          };
          const ref = mediaSpeciesIndex.get(change.mediaId);
          let speciesCaption = "";
          if (ref) {
            const lookupFn = await ensureTaxonomyLookup();
            speciesCaption = resolveMediaSpeciesLabel(ref, lang, lookupFn);
          }
          items.push({ photo, caption: speciesCaption });
        }
        setInsertDraft(d =>
          d?.photoRequest === request ? { ...d, singleItems: items, photoBusy: false } : d,
        );
        return;
      }

      let parts = [...photoParts(insertDraft.pendingPhoto)];
      if (Array.isArray(change)) {
        for (const file of change) {
          const prepared = await prepareRoutePhoto(file);
          parts.push(defaultHotspot ? { ...prepared, hotspot: defaultHotspot } : prepared);
        }
      } else if ("remove" in change) {
        parts = parts.filter(p => p.id !== change.remove);
      } else if (parts.some(p => p.mediaId === change.mediaId)) {
        parts = parts.filter(p => p.mediaId !== change.mediaId);
      } else {
        const response = await fetch(`/api/route-photo?id=${encodeURIComponent(change.mediaId)}`, {
          credentials: "omit", referrerPolicy: "no-referrer",
        });
        if (!response.ok) throw new Error("Photo unavailable");
        const hotspot = change.hotspot || defaultHotspot;
        parts.push({
          ...await prepareRoutePhoto(await response.blob()),
          mediaId: change.mediaId,
          ...(hotspot ? { hotspot } : {}),
        });
      }
      const prepared = await composeRoutePhotos(parts, insertDraft.collageTwoUp);
      const hotspotDefault = collageDefaultCaption(parts);
      setInsertDraft(d => {
        if (d?.photoRequest !== request) return d;
        const captionState = nextAutoCaption(d.label, d.autoCaption, hotspotDefault);
        return {
          ...d,
          pendingPhoto: prepared,
          collageTwoUp: prepared?.collageTwoUp,
          photoBusy: false,
          label: captionState.label,
          autoCaption: captionState.autoCaption,
        };
      });
    } catch {
      const photoError = L("사진을 불러오지 못했습니다. 다시 시도하거나 기기에서 선택해 주세요.",
        "Could not load the photo. Try again or choose a file from your device.");
      setInsertDraft(d => d?.photoRequest === request ? { ...d, photoBusy: false, photoError } : d);
    }
  };

  const toggleCollageTwoUp = async () => {
    if (!insertDraft || insertDraft.photoBusy) return;
    const parts = photoParts(insertDraft.pendingPhoto);
    if (parts.length !== 2) return;
    const current: CollageTwoUpMode =
      insertDraft.collageTwoUp ??
      insertDraft.pendingPhoto?.collageTwoUp ??
      (parts.every(p => p.width > p.height) ? "rows" : "cols");
    const next: CollageTwoUpMode = current === "rows" ? "cols" : "rows";
    const request = Symbol();
    setInsertDraft(d => d && { ...d, photoBusy: true, photoRequest: request });
    try {
      const prepared = await composeRoutePhotos(parts, next);
      setInsertDraft(d =>
        d?.photoRequest === request
          ? { ...d, pendingPhoto: prepared, collageTwoUp: next, photoBusy: false }
          : d,
      );
    } catch {
      setInsertDraft(d => (d?.photoRequest === request ? { ...d, photoBusy: false } : d));
    }
  };

  const handleDeletePhotoCueById = (cueId: string) => {
    setInsertDraft(null);
    setPendingPhotoSavePrompt(false);
    setEdits(prev => ({ ...prev, photoCues: (prev.photoCues ?? []).filter(c => c.id !== cueId) }));
  };

  const addPoint = (point: RoutePoint, kind: CustomStopKind) => {
    if (!insertDraft) return;
    if (insertDraft.editingStopId) {
      const editId = insertDraft.editingStopId;
      setEdits(prev => ({
        ...prev,
        customStops: prev.customStops.map(s =>
          s.id === editId ? { ...s, label: point.label, lat: point.lat, lon: point.lon } : s,
        ),
      }));
      setInsertDraft(null);
      return;
    }
    const stop: CustomStop = {
      id: `cs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      afterStopId: insertDraft.afterStopId, kind, label: point.label, lat: point.lat, lon: point.lon,
    };
    setEdits(prev => ({ ...prev, customStops: insertCustomPoint(prev.customStops, stop) }));
    setInsertDraft(null);
    setBeforeFirstOpen(false);
  };

  const handleSaveDraft = () => {
    setShowSettingsMenu(false);
    try {
      const labelTag = [country || (isKo ? "전세계" : "World"), year.replaceAll(",", "-") || ""].filter(Boolean).join("-");
      const json = serializeRouteDraft(edits, routePhotos, {
        mapStyle,
        viewMode,
        detailMode,
        dotScale,
        lineScale,
        fontScale,
        hudInset,
        fontPreset,
        aspectRatio,
        videoDurationSec,
        photoDurationSec,
        photoScale,
        hudWidthScale,
        hudPosition: hudPosition ?? null,
        photoPosition: photoPosition ?? null,
        photoLeftPosition: photoLeftPosition ?? null,
      });
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      triggerBlobDownload(URL.createObjectURL(blob), draftFileName(labelTag, isKo));
      setDraftNotice({
        kind: "ok",
        text: L("편집 내용을 임시 파일로 저장했습니다.", "Saved edits to a draft file."),
      });
    } catch {
      setDraftNotice({
        kind: "error",
        text: L("임시 파일 저장에 실패했습니다.", "Could not save the draft file."),
      });
    }
  };

  const handleLoadDraft = async (file: File) => {
    setShowSettingsMenu(false);
    try {
      const draft = parseRouteDraft(await file.text());
      const importedPhotos = Object.values(draft.photos);
      if (importedPhotos.length) {
        setRoutePhotos(current => ({ ...current, ...draft.photos }));
        photoWrites.current = photoWrites.current
          .then(() => Promise.all(importedPhotos.map(p => saveRoutePhoto(p))).then(() => {}))
          .catch(error => console.error("Route draft photo save failed", error));
      }
      setEdits(() => draft.edits);
      if (draft.settings) {
        const s = draft.settings;
        if (s.mapStyle) {
          setMapStyle(s.mapStyle);
          savePref(ROUTES_MAP_STYLE_KEY, s.mapStyle);
        }
        if (s.viewMode) setViewMode(s.viewMode);
        if (s.detailMode) setDetailMode(s.detailMode);
        if (s.dotScale !== undefined) setDotScale(s.dotScale);
        if (s.lineScale !== undefined) setLineScale(s.lineScale);
        if (s.fontScale !== undefined) setFontScale(s.fontScale);
        if (s.hudInset !== undefined) setHudInset(s.hudInset);
        if (s.fontPreset) setFontPreset(s.fontPreset);
        if (s.aspectRatio) setAspectRatio(s.aspectRatio);
        if (s.videoDurationSec !== undefined) setVideoDurationSec(s.videoDurationSec);
        if (s.photoDurationSec !== undefined) {
          setPhotoDurationSec(s.photoDurationSec);
          savePref("routes.photoDurationSec", s.photoDurationSec);
        }
        if (s.photoScale !== undefined) setPhotoScale(s.photoScale);
        if (s.hudWidthScale !== undefined) setHudWidthScale(s.hudWidthScale);
        const targetAspect = s.aspectRatio ?? aspectRatio;
        if (s.hudPosition !== undefined) setHudPositionForAspect(targetAspect, s.hudPosition ?? undefined);
        if (s.photoPosition !== undefined) setPhotoPositionForAspect(targetAspect, s.photoPosition ?? undefined);
        if (s.photoLeftPosition !== undefined) setPhotoLeftPositionForAspect(targetAspect, s.photoLeftPosition ?? undefined);
      }
      setInsertDraft(null);
      setPickTarget(null);
      setEditingBlockKey(null);
      setPlaying(false);
      setPlayMs(null);
      setDraftNotice({
        kind: "ok",
        text: L("임시 파일에서 편집 내용을 불러왔습니다.", "Loaded edits from the draft file."),
      });
    } catch {
      setDraftNotice({
        kind: "error",
        text: L("올바른 LiferAtlas 경로 편집 파일(.json)이 아닙니다.", "Not a valid LiferAtlas route draft file (.json)."),
      });
    }
  };

  const handleConfirmPhoto = () => {
    if (!insertDraft) return;
    if (insertDraft.stopKind === "photo") {
      const photoTarget = insertDraft.afterStopId.replace(/^before:/, "");
      const show = insertDraft.photoShow !== false;
      const layout = insertDraft.photoLayout ?? "single";
      if (show) {
        if (layout === "single") {
          const singleItems = insertDraft.singleItems ?? [];
          if (!singleItems.length) {
            photoInputRef.current?.click();
            return;
          }
          setRoutePhotos(prev => {
            const next = { ...prev };
            for (const item of singleItems) next[item.photo.id] = item.photo;
            return next;
          });
          const items: RoutePhotoItem[] = singleItems.map(item => ({
            photoId: item.photo.id,
            ...(item.caption.trim() ? { caption: item.caption.trim() } : {}),
          }));
          const cue: RoutePhotoCue = {
            id: `pc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            afterStopId: photoTarget,
            mode: "show",
            layout: "single",
            photoId: items[0].photoId,
            ...(items[0].caption ? { caption: items[0].caption } : {}),
            items,
          };
          setEdits(prev => ({
            ...prev,
            photoCues: [...(prev.photoCues ?? []).filter(c => c.afterStopId !== photoTarget), cue],
          }));
        } else {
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
            layout: "collage",
            photoId: photo.id,
            caption: insertDraft.label.trim() || undefined,
          };
          setEdits(prev => ({
            ...prev,
            photoCues: [...(prev.photoCues ?? []).filter(c => c.afterStopId !== photoTarget), cue],
          }));
        }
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
      setBeforeFirstOpen(false);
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

  const firstStop = story.stops[0];
  const beforeKey = firstStop ? beforeVisitKey(firstStop.id) : undefined;
  const renderInsertMenu = (draft: InsertDraft, stop?: VisitStop, custom?: CustomStop) => (
    <>
      {!draft.editingCueId && !draft.editingStopId && draft.stopKind !== "photo" && <div className="routes-insert-kinds">
        <button type="button" onClick={() => {
          handleStartPick({ kind: "new-stop", afterStopId: draft.afterStopId, stopKind: "waypoint",
            label: L("경유지", "Waypoint") });
          setInsertDraft(null);
        }}>{L("지도에서 고르기", "Pick on map")}</button>
        {([
          ["airport", L("공항 추가", "Add airport")],
          ["home", L("시작점 추가", "Add start point")],
        ] as const).map(([kind, label]) => (
          <button type="button" key={kind} className={draft.stopKind === kind ? "is-active" : undefined}
            onClick={() => {
              if (kind === "home" && edits.home) addPoint(edits.home, "home");
              else setInsertDraft({ ...draft, stopKind: kind });
            }}>{label}</button>
        ))}
      </div>}
      {draft.stopKind === "home" && !edits.home && (
        <small>{L("상단에서 시작점을 먼저 지정해 주세요.", "Set the start point in the toolbar first.")}</small>
      )}
      {draft.stopKind === "airport" && (
        <RoutePlaceSearch key="airport" airport visits={checklists}
          onPick={place => addPoint(place, "airport")} />
      )}
      {draft.stopKind === "photo" && draft.afterStopId === beforeKey && (
        <small>{L("첫 일정 도착 시 표시됩니다.", "Shown on arrival at the first stop.")}</small>
      )}
      {draft.stopKind === "photo" && (
        <>
          {draft.photoShow !== false && (() => {
            const photoLayout = draft.photoLayout ?? "single";
            const singleItems = draft.singleItems ?? [];
            const selectedMediaIds =
              photoLayout === "single"
                ? singleItems.flatMap(item => (item.photo.mediaId ? [item.photo.mediaId] : []))
                : photoParts(draft.pendingPhoto).flatMap(p => (p.mediaId ? [p.mediaId] : []));
            const singleLimitReached = photoLayout === "single" && singleItems.length >= MAX_SINGLE_PHOTOS;
            const stopVisits = stop ? [...new Set(stop.subIds)].flatMap(id => visitsById.get(id) ?? []) : [];
            const stopHotspot = stopVisits[0]?.loc || stop?.label || custom?.label;

            return (
              <>
                <div
                  className="routes-view-toggle routes-photo-mode-toggle"
                  role="group"
                  aria-label={L("사진 구성 방식", "Photo layout mode")}
                >
                  <button
                    type="button"
                    disabled={draft.photoBusy}
                    aria-pressed={photoLayout === "single"}
                    onClick={() => void switchPhotoLayout("single")}
                  >
                    {L("단일 사진 (최대 4장)", "Individual (up to 4)")}
                  </button>
                  <button
                    type="button"
                    disabled={draft.photoBusy}
                    aria-pressed={photoLayout === "collage"}
                    onClick={() => void switchPhotoLayout("collage")}
                  >
                    {L("콜라주 만들기", "Collage")}
                  </button>
                </div>

                {stop && (
                  <RoutePhotoPicker
                    visits={stopVisits}
                    busy={draft.photoBusy}
                    selected={selectedMediaIds}
                    limitReached={singleLimitReached}
                    getPhotoLabel={getPhotoLabel}
                    onPick={(mediaId, hotspot) => void updatePhotos({ mediaId, hotspot }, stopHotspot)}
                  />
                )}
                {draft.photoError && <small role="alert">{draft.photoError}</small>}

                {photoLayout === "single" ? (
                  <>
                    {singleItems.length > 0 && (
                      <div className="route-photo-single-list">
                        {singleItems.map((item, i) => (
                          <div className="route-photo-single-row" key={item.photo.id}>
                            <img
                              className={item.photo.width / Math.max(1, item.photo.height) < 4 / 3 - 0.02 ? "is-portrait" : undefined}
                              src={item.photo.dataUrl}
                              alt={item.caption || L("사진 미리보기", "Photo preview")}
                            />
                            <input
                              type="text"
                              placeholder={L("사진 캡션 (선택)", "Caption (optional)")}
                              value={item.caption}
                              onChange={e => {
                                const val = e.target.value;
                                setInsertDraft(d =>
                                  d
                                    ? {
                                        ...d,
                                        singleItems: (d.singleItems ?? []).map(entry =>
                                          entry.photo.id === item.photo.id ? { ...entry, caption: val } : entry,
                                        ),
                                      }
                                    : d,
                                );
                              }}
                            />
                            <button
                              type="button"
                              className="routes-mini-btn plain"
                              disabled={draft.photoBusy}
                              aria-label={isKo ? `사진 ${i + 1} 제외` : `Remove photo ${i + 1}`}
                              onClick={() => void updatePhotos({ remove: item.photo.id })}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="routes-photo-picker-row">
                      <button
                        type="button"
                        className="routes-mini-btn"
                        disabled={draft.photoBusy || singleLimitReached}
                        onClick={() => photoInputRef.current?.click()}
                      >
                        <ImageIcon size={13} />
                        {draft.photoBusy
                          ? L("불러오는 중...", "Loading...")
                          : singleItems.length > 0
                            ? L(`사진 추가 (${singleItems.length}/${MAX_SINGLE_PHOTOS})`, `Add photo (${singleItems.length}/${MAX_SINGLE_PHOTOS})`)
                            : L("기기에서 사진 선택", "Choose photo from device")}
                      </button>
                    </div>
                    {singleLimitReached && (
                      <small>
                        {L(
                          "단일 사진은 최대 4장까지 넣을 수 있습니다. 더 여러 장은 '콜라주 만들기'를 선택해 주세요.",
                          "Up to 4 individual photos. Switch to Collage to add more.",
                        )}
                      </small>
                    )}
                  </>
                ) : (
                  <>
                    {draft.pendingPhoto && (
                      <div className="route-photo-composition">
                        <img
                          className="routes-photo-draft-preview"
                          src={draft.pendingPhoto.dataUrl}
                          alt={L("콜라주 미리보기", "Collage preview")}
                        />
                        <div>
                          {photoParts(draft.pendingPhoto).map((part, i) => (
                            <button
                              type="button"
                              key={part.id}
                              disabled={draft.photoBusy}
                              aria-label={isKo ? `사진 ${i + 1} 제외` : `Remove photo ${i + 1}`}
                              onClick={() => void updatePhotos({ remove: part.id })}
                            >
                              <img
                                className={part.width / Math.max(1, part.height) < 4 / 3 - 0.02 ? "is-portrait" : undefined}
                                src={part.dataUrl}
                                alt=""
                              />
                              <X size={13} />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="routes-photo-picker-row">
                      {photoParts(draft.pendingPhoto).length === 2 && (
                        <button
                          type="button"
                          className="routes-mini-btn"
                          disabled={draft.photoBusy}
                          onClick={() => void toggleCollageTwoUp()}
                        >
                          {L("배치 변경", "Switch layout")}
                        </button>
                      )}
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
                            ? L("사진 추가", "Add photo")
                            : L("기기에서 사진 선택", "Choose photo from device")}
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder={L("콜라주 이름 / 캡션 (선택)", "Collage caption (optional)")}
                      value={draft.label}
                      onChange={e =>
                        setInsertDraft(d => (d ? { ...d, label: e.target.value } : d))
                      }
                    />
                  </>
                )}
              </>
            );
          })()}

          <div className="routes-insert-actions">
            <button
              type="button"
              className="primary"
              disabled={
                draft.photoBusy ||
                (draft.photoShow !== false &&
                  ((draft.photoLayout ?? "single") === "single"
                    ? !(draft.singleItems?.length)
                    : !draft.pendingPhoto))
              }
              onClick={handleConfirmPhoto}
            >
              {draft.photoShow === false ? (
                <>
                  <ImageOff size={13} />
                  {L("사진 숨김 적용", "Hide photo here")}
                </>
              ) : (
                L("저장", "Save")
              )}
            </button>
            <button
              type="button"
              className="routes-insert-delete-btn"
              onClick={() => {
                if (draft.editingCueId) handleDeletePhotoCueById(draft.editingCueId);
                else setInsertDraft(null);
              }}
            >
              {L("삭제", "Delete")}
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

  // Memoize the schedule editor pane so 40fps playback ticks (playMs) never reconcile the schedule list DOM.
  const editorPane = useMemo(() => {
    const photoCueByStopId = new Map((edits.photoCues ?? []).map(c => [c.afterStopId, c]));
    const beforePhotoCue = firstStop ? photoCueByStopId.get(firstStop.id) : undefined;
    const beforeHasPhoto = Boolean(beforePhotoCue && beforePhotoCue.mode === "show");
    const isBeforePhotoOpen = Boolean(
      (beforePhotoCue && insertDraft?.editingCueId === beforePhotoCue.id) ||
        (beforeKey && !insertDraft?.editingCueId && insertDraft?.afterStopId === beforeKey && insertDraft.stopKind === "photo"),
    );
    const isBeforeLocationOpen = Boolean(beforeKey && !insertDraft?.editingCueId && insertDraft?.afterStopId === beforeKey && insertDraft.stopKind !== "photo");
    const isBeforeExpanded = beforeFirstOpen || isBeforePhotoOpen || isBeforeLocationOpen;
    return (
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
              {isBeforeExpanded ? (
                <div
                  className="routes-item routes-before-first-expanded"
                  onClick={() => {
                    if (isBeforePhotoOpen || isBeforeLocationOpen) setInsertDraft(null);
                    setBeforeFirstOpen(false);
                  }}
                >
                  <div className="routes-item-body">
                    <div className="routes-item-title">
                      <strong className="routes-before-first-placeholder">{L("첫 일정 앞", "Before first stop")}</strong>
                    </div>
                  </div>
                  <div className="routes-item-actions" onClick={e => e.stopPropagation()}>
                    <div className="routes-group-actions">
                      <button
                        type="button"
                        aria-expanded={isBeforePhotoOpen}
                        aria-pressed={beforeHasPhoto}
                        className={isBeforePhotoOpen || beforeHasPhoto ? "routes-mini-btn is-active routes-icon-action routes-action-photo" : "routes-mini-btn plain routes-icon-action routes-action-photo"}
                        title={beforeHasPhoto ? L("사진 편집", "Edit photo") : L("사진 추가", "Add photo")}
                        aria-label={beforeHasPhoto ? L("사진 편집", "Edit photo") : L("사진 추가", "Add photo")}
                        onClick={() => {
                          if (beforePhotoCue) editPhoto(beforePhotoCue);
                          else setInsertDraft(isBeforePhotoOpen ? null : { afterStopId: beforeKey, stopKind: "photo", label: "" });
                        }}
                      >
                        <ImagePlus size={14} />
                      </button>
                      <button
                        type="button"
                        aria-expanded={isBeforeLocationOpen}
                        className={isBeforeLocationOpen ? "routes-mini-btn is-active routes-icon-action routes-action-location" : "routes-mini-btn plain routes-icon-action routes-action-location"}
                        title={L("위치 추가", "Add location")}
                        aria-label={L("위치 추가", "Add location")}
                        onClick={() => setInsertDraft(isBeforeLocationOpen ? null : { afterStopId: beforeKey, label: "" })}
                      >
                        <MapPinPlus size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="routes-item routes-empty-insert"
                  aria-label={L("첫 일정 앞에 추가", "Add before first stop")}
                  aria-expanded={false}
                  onClick={() => setBeforeFirstOpen(true)}
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              )}
              {insertDraft?.afterStopId === beforeKey && !insertDraft.editingCueId && (
                <div className={insertDraft.stopKind === "photo" ? "routes-insert-card is-photo-card" : "routes-insert-card"}>
                  {renderInsertMenu(insertDraft, firstStop)}
                </div>
              )}
            </div>
          )}
          {tripGroups.map(group => {
            const visitCount = group.nodes.filter(n => n.kind === "visit" || n.kind === "custom" || n.kind === "hidden").length;
            const hasTripBar = !group.isHidden && visitCount >= 1;
            const isLinkedBlock = !group.isHidden && visitCount >= 2;
            const canUnblock =
              isLinkedBlock &&
              (group.nodes.some(n => (n.kind === "visit" || n.kind === "custom") && n.transitionKey) ||
                group.nodes.some(n => n.kind === "hidden"));
            const isBlockEditing = hasTripBar && editingBlockKey === group.key;
            const isSpeedOpen = isBlockEditing && speedEditorBlockKey === group.key;
            const groupSpeedPct = Math.round((group.speed ?? 1) * 100);
            const selectedEditingGroup = editingBlockKey ? tripGroups.find(g => g.key === editingBlockKey) : undefined;
            const isMergeTarget = Boolean(selectedEditingGroup && selectedEditingGroup.key !== group.key && hasTripBar);
            const barColor =
              !isLinkedBlock && group.nodes[0]?.stop?.isHomeRegion
                ? "#94a3b8"
                : group.color;

            return (
              <div
                key={group.key}
                className={`routes-trip-group${hasTripBar ? " has-bar" : ""}${isLinkedBlock ? " is-linked" : ""}`}
                style={hasTripBar && barColor ? ({ "--trip-color": barColor } as CSSProperties) : undefined}
              >
                {hasTripBar && (
                  <button
                    type="button"
                    className={`routes-trip-group-bar${isBlockEditing ? " is-active" : ""}${isMergeTarget ? " is-merge-target" : ""}`}
                    aria-pressed={isBlockEditing}
                    title={
                      isBlockEditing
                        ? L("편집 닫기", "Close options")
                        : isMergeTarget
                          ? L("이 일정까지 그룹으로 묶기", "Merge group up to here")
                          : isLinkedBlock
                            ? L("그룹 편집 (묶기 · 나누기 · 색상 · 해제)", "Edit group (merge, split, color, ungroup)")
                            : L("일정 선 선택 (다른 선 클릭 시 그룹화 · 색상 변경)", "Select bar (click another bar to group, or change color)")
                    }
                    aria-label={
                      isBlockEditing
                        ? L("편집 닫기", "Close options")
                        : isMergeTarget
                          ? L("이 일정까지 그룹으로 묶기", "Merge group up to here")
                          : isLinkedBlock
                            ? L("그룹 편집 (묶기 · 나누기 · 색상 · 해제)", "Edit group (merge, split, color, ungroup)")
                            : L("일정 선 선택 (다른 선 클릭 시 그룹화 · 색상 변경)", "Select bar (click another bar to group, or change color)")
                    }
                    onClick={() => {
                      if (isBlockEditing) {
                        setEditingBlockKey(null);
                      } else if (selectedEditingGroup) {
                        const range = getMergeRange(selectedEditingGroup.nodes, group.nodes);
                        if (range) {
                          setPendingMerge({
                            firstNodes: selectedEditingGroup.nodes,
                            secondNodes: group.nodes,
                            count: range.count,
                          });
                        } else {
                          setEditingBlockKey(group.key);
                        }
                      } else {
                        setEditingBlockKey(group.key);
                      }
                    }}
                  />
                )}
                {isBlockEditing && (
                  <div className="routes-trip-group-tools" role="toolbar" aria-label={L("그룹 편집 옵션", "Group options")}>
                    <div className="routes-trip-group-tools-row">
                      <div className="routes-group-color-swatches" role="group" aria-label={L("그룹 색상 변경", "Change group color")}>
                        {ROUTE_GROUP_COLOR_PRESETS.map(hex => {
                          const isSelectedColor = group.color?.toLowerCase() === hex;
                          return (
                            <button
                              key={hex}
                              type="button"
                              className={isSelectedColor ? "routes-color-swatch is-selected" : "routes-color-swatch"}
                              style={{ background: hex }}
                              aria-label={L("그룹 색상 선택", "Select group color") + " " + hex}
                              aria-pressed={isSelectedColor}
                              onClick={() => handleSetGroupColor(group.nodes, hex)}
                            />
                          );
                        })}
                        <label className="routes-color-custom" title={L("직접 색상 선택", "Pick custom color")}>
                          <input
                            type="color"
                            value={group.color && /^#[0-9a-f]{6}$/i.test(group.color) ? group.color : "#38bdf8"}
                            aria-label={L("직접 색상 선택", "Pick custom color")}
                            onChange={e => handleSetGroupColor(group.nodes, e.target.value)}
                          />
                          <span>+</span>
                        </label>
                      </div>
                      <div className="routes-trip-group-tools-right">
                        <button
                          type="button"
                          className={
                            isSpeedOpen || groupSpeedPct !== 100
                              ? "routes-mini-btn is-active routes-group-speed-btn"
                              : "routes-mini-btn routes-group-speed-btn"
                          }
                          aria-expanded={isSpeedOpen}
                          title={L("그룹 이동 속도 설정", "Group playback speed")}
                          aria-label={L("그룹 이동 속도 설정", "Group playback speed")}
                          onClick={() => setSpeedEditorBlockKey(isSpeedOpen ? null : group.key)}
                        >
                          <Settings size={12} aria-hidden="true" />
                          {groupSpeedPct !== 100 && <span>{groupSpeedPct}%</span>}
                        </button>
                        {canUnblock && (
                          <button
                            type="button"
                            className="routes-mini-btn routes-group-ungroup-btn"
                            onClick={() => {
                              setEditingBlockKey(null);
                              setPendingUnblock({ count: visitCount, nodes: group.nodes });
                            }}
                          >
                            {L("그룹 해제", "Ungroup")}
                          </button>
                        )}
                      </div>
                    </div>
                    {isSpeedOpen && (
                      <div className="routes-group-speed-panel" role="group" aria-label={L("그룹 이동 속도", "Group travel speed")}>
                        <div className="routes-group-speed-head">
                          <span>{L("이동 속도", "Travel speed")}</span>
                          <button
                            type="button"
                            className={groupSpeedPct !== 100 ? "routes-slider-val is-modified" : "routes-slider-val"}
                            disabled={groupSpeedPct === 100}
                            title={L("100%로 되돌리기", "Reset to 100%")}
                            onClick={() => handleSetGroupSpeed(group.nodes, 1)}
                          >
                            {groupSpeedPct}%
                            {groupSpeedPct !== 100 && <RotateCcw size={10} aria-hidden="true" />}
                          </button>
                        </div>
                        <input
                          type="range"
                          className="routes-slider-input"
                          min={10}
                          max={500}
                          step={10}
                          value={groupSpeedPct}
                          aria-label={L("그룹 이동 속도 (%)", "Group travel speed (%)")}
                          onChange={e => handleSetGroupSpeed(group.nodes, Number(e.target.value) / 100)}
                        />
                        <div className="routes-group-speed-presets">
                          {ROUTE_GROUP_SPEED_PRESETS.map(pct => (
                            <button
                              key={pct}
                              type="button"
                              className={groupSpeedPct === pct ? "is-active" : undefined}
                              aria-pressed={groupSpeedPct === pct}
                              onClick={() => handleSetGroupSpeed(group.nodes, pct / 100)}
                            >
                              {pct}%
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <small className="routes-trip-group-hint">
                      {L("다른 일정의 선을 누르면 그룹으로 묶입니다", "Click another stop bar to merge into a group")}
                    </small>
                  </div>
                )}

                <div className="routes-trip-group-items">
                  {group.nodes.map((node, nodeIdx) => {
                    const stop = node.stop;
                    const isHiddenNode = node.kind === "hidden";
                    const isVisitNode = node.kind === "visit";
                    const isPhotoNode = node.kind === "photo" && Boolean(node.photoCue);
                    const photoThumb = isPhotoNode && node.photoCue?.photoId ? routePhotos[node.photoCue.photoId] : undefined;
                    const insertId = isVisitNode ? stop?.id : node.kind === "custom" ? node.customStop?.id : undefined;
                    const stopIdx = insertId ? stopIndices.get(insertId) : undefined;
                    let splitPreviewSource: StoryNode | undefined;
                    if (isBlockEditing && isLinkedBlock && (node.kind === "visit" || node.kind === "custom")) {
                      for (let j = nodeIdx - 1; j >= 0; j--) {
                        const prev = group.nodes[j];
                        if (prev.kind === "visit" || prev.kind === "custom") {
                          if (prev.transitionKey) splitPreviewSource = prev;
                          break;
                        }
                      }
                    }
                    const existingPhotoCue = insertId ? photoCueByStopId.get(insertId) : undefined;
                    const hasPhoto = Boolean(existingPhotoCue && existingPhotoCue.mode === "show");
                    const nextNode = group.nodes[nodeIdx + 1];
                    const prevNode = nodeIdx > 0 ? group.nodes[nodeIdx - 1] : undefined;
                    const hasAttachedPhotoBelow = Boolean(
                      insertId && nextNode?.kind === "photo" && nextNode.photoCue?.afterStopId === insertId,
                    );
                    const prevStopId =
                      prevNode?.kind === "visit" ? prevNode.stop?.id : prevNode?.kind === "custom" ? prevNode.customStop?.id : undefined;
                    const attachedParentId =
                      isPhotoNode && prevStopId && node.photoCue?.afterStopId === prevStopId ? prevStopId : undefined;
                    const locationTargetId = attachedParentId ?? (!hasAttachedPhotoBelow ? insertId : undefined);
                    const isEditingThisPhoto = Boolean(insertDraft?.editingCueId && insertDraft.editingCueId === node.photoCue?.id);
                    const isEditingThisStop = Boolean(insertDraft?.editingStopId && insertDraft.editingStopId === node.customStop?.id);
                    const isPhotoOpen = Boolean(
                      (existingPhotoCue && insertDraft?.editingCueId === existingPhotoCue.id) ||
                        (!insertDraft?.editingCueId && !insertDraft?.editingStopId && insertId && insertDraft?.afterStopId === insertId && insertDraft.stopKind === "photo"),
                    );
                    const isNewPhotoOpen = Boolean(
                      !insertDraft?.editingCueId && !insertDraft?.editingStopId && insertId && insertDraft?.afterStopId === insertId && insertDraft.stopKind === "photo",
                    );
                    const isLocationOpen = Boolean(
                      !insertDraft?.editingCueId && !insertDraft?.editingStopId && locationTargetId && insertDraft?.afterStopId === locationTargetId && insertDraft.stopKind !== "photo",
                    );
                    const isInsertOpen = isEditingThisPhoto || isEditingThisStop || isNewPhotoOpen || isLocationOpen;

                    const photoButton = insertId && (
                      <button
                        type="button"
                        aria-expanded={isPhotoOpen}
                        aria-pressed={hasPhoto}
                        className={isPhotoOpen || hasPhoto ? "routes-mini-btn is-active routes-icon-action routes-action-photo" : "routes-mini-btn plain routes-icon-action routes-action-photo"}
                        title={hasPhoto ? L("사진 편집", "Edit photo") : L("사진 추가", "Add photo")}
                        aria-label={hasPhoto ? L("사진 편집", "Edit photo") : L("사진 추가", "Add photo")}
                        onClick={() => {
                          if (existingPhotoCue) editPhoto(existingPhotoCue);
                          else setInsertDraft(isPhotoOpen ? null : { afterStopId: insertId, stopKind: "photo", label: "" });
                        }}
                      >
                        <ImagePlus size={14} />
                      </button>
                    );

                    const locationButton = locationTargetId && (
                      <div className="routes-between-location-anchor">
                        <button
                          type="button"
                          aria-expanded={isLocationOpen}
                          className={
                            isLocationOpen
                              ? "routes-mini-btn is-active routes-icon-action routes-between-location-btn"
                              : "routes-mini-btn routes-icon-action routes-between-location-btn"
                          }
                          title={L("이 아래에 위치 추가", "Add location below")}
                          aria-label={L("이 아래에 위치 추가", "Add location below")}
                          onClick={e => {
                            e.stopPropagation();
                            setInsertDraft(isLocationOpen ? null : { afterStopId: locationTargetId, label: "" });
                          }}
                        >
                          <MapPinPlus size={13} />
                        </button>
                      </div>
                    );

                    return (
                      <div className={attachedParentId ? "routes-entry is-attached-photo" : "routes-entry"} key={node.id}>
                        {splitPreviewSource && (
                          <button
                            type="button"
                            className="routes-split-preview"
                            onClick={() => handleUnlinkTransitions([splitPreviewSource!])}
                          >
                            <span>
                              <Scissors size={11} aria-hidden="true" />
                              {L("여기서 그룹 나누기", "Split group here")}
                            </span>
                          </button>
                        )}
                        <div
                          ref={el => {
                            if (el) nodeElMapRef.current.set(node.id, el);
                            else nodeElMapRef.current.delete(node.id);
                          }}
                          className={`routes-item is-${node.kind}${hasAttachedPhotoBelow ? " has-attached-photo" : ""}${attachedParentId ? " is-sub-photo" : ""}${isPhotoNode && node.photoCue?.mode === "hide" ? " is-photo-hide" : ""}${stop?.isHomeRegion && !isHiddenNode ? " is-seoul" : ""}${stop?.isOverseas && !isHiddenNode ? " is-overseas" : ""}${selectedNodeId === node.id ? " is-selected" : ""}`}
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
                          {isPhotoNode && <span
                            className="routes-item-icon"
                            aria-hidden="true"
                          >
                            {node.photoCue?.mode === "hide" ? (
                              <ImageOff size={13} />
                            ) : photoThumb ? (
                              <img
                                className={
                                  photoThumb.width / Math.max(1, photoThumb.height) < 4 / 3 - 0.02
                                    ? "routes-photo-thumb is-portrait"
                                    : "routes-photo-thumb"
                                }
                                src={photoThumb.dataUrl}
                                alt=""
                              />
                            ) : (
                              <ImageIcon size={13} />
                            )}
                          </span>}

                          <div className="routes-item-body">
                            {stop && (
                              <div className="routes-item-meta">
                                <span>{formatDateRange(stop.startDate, stop.endDate)}</span>
                                <span className="routes-meta-checklists">
                                  · {isKo
                                    ? `체크리스트 ${stop.checklistCount}개`
                                    : `${stop.checklistCount} ${stop.checklistCount === 1 ? "checklist" : "checklists"}`}
                                </span>
                                {isVisitNode && stop.subIds.some(id => visitsById.get(id)?.hasMedia) && (
                                  <span className="routes-media-badge" data-present="true">
                                    {L("미디어", "Media")}
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="routes-item-title">
                              {node.customStop && (
                                <span className={isHiddenNode ? "routes-kind-pill is-muted" : "routes-kind-pill"}>
                                  {node.customStop.kind === "airport" ? L("공항", "Airport") : node.customStop.kind === "stay" ? L("숙소", "Stay") : node.customStop.kind === "home" ? L("시작점", "Start") : L("경유", "Stop")}
                                </span>
                              )}
                              <strong>{node.label}</strong>
                              {isHiddenNode && <span className="routes-kind-pill is-muted">{L("숨김", "Hidden")}</span>}
                              {!isHiddenNode && stop?.isHomeRegion && <span className="routes-kind-pill is-muted">{L("통계만", "Stats")}</span>}
                              {isPhotoNode && node.photoCue && (
                                <span className={node.photoCue.mode === "hide" ? "routes-kind-pill is-muted" : "routes-kind-pill is-photo"}>
                                  {node.photoCue.mode === "hide"
                                    ? L("사진 숨김", "Hide photo")
                                    : node.photoCue.layout === "collage"
                                      ? L("콜라주", "Collage")
                                      : (node.photoCue.items?.length ?? 0) > 1
                                        ? isKo
                                          ? `사진 ${node.photoCue.items!.length}`
                                          : `${node.photoCue.items!.length} photos`
                                        : L("사진", "Photo")}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="routes-item-actions" onClick={e => e.stopPropagation()}>
                            {isHiddenNode && stop && (
                              <button
                                type="button"
                                className="routes-mini-btn plain routes-icon-action routes-restore-btn"
                                title={L("경로에 복원", "Restore to route")}
                                aria-label={L("경로에 복원", "Restore to route")}
                                onClick={() => handleRestoreStop(stop.subIds)}
                              >
                                <Eye size={13} />
                              </button>
                            )}
                            {isHiddenNode && !stop && node.customStop && (
                              <div className="routes-group-actions">
                                <button
                                  type="button"
                                  className="routes-mini-btn plain routes-icon-action routes-action-photo routes-restore-btn"
                                  title={L("경로에 복원", "Restore to route")}
                                  aria-label={L("경로에 복원", "Restore to route")}
                                  onClick={() => handleRestoreCustomStop(node.customStop!.id)}
                                >
                                  <Eye size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="routes-mini-btn plain routes-icon-action routes-action-hide"
                                  title={L("삭제", "Delete")}
                                  aria-label={L("삭제", "Delete")}
                                  onClick={() => handleDeleteCustomStop(node.customStop!.id)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            )}
                            {insertId && stopIdx !== undefined && (
                              <div className={node.customStop ? "routes-group-actions has-edit-pin" : "routes-group-actions"}>
                                {node.customStop && (
                                  <button
                                    type="button"
                                    aria-expanded={node.customStop.kind === "airport" ? isEditingThisStop : undefined}
                                    className={
                                      isEditingThisStop
                                        ? "routes-mini-btn is-active routes-icon-action routes-action-edit"
                                        : "routes-mini-btn plain routes-icon-action routes-action-edit"
                                    }
                                    title={node.customStop.kind === "airport" ? L("공항 다시 검색", "Change airport") : L("위치 수정", "Move pin")}
                                    aria-label={node.customStop.kind === "airport" ? L("공항 다시 검색", "Change airport") : L("위치 수정", "Move pin")}
                                    onClick={() => {
                                      if (node.customStop!.kind === "airport") {
                                        setInsertDraft(
                                          isEditingThisStop
                                            ? null
                                            : {
                                                afterStopId: node.customStop!.id,
                                                editingStopId: node.customStop!.id,
                                                stopKind: "airport",
                                                label: node.customStop!.label,
                                              },
                                        );
                                      } else {
                                        setInsertDraft(null);
                                        handleStartPick({ kind: "edit-stop", stopId: node.customStop!.id, label: node.customStop!.label });
                                      }
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </button>
                                )}
                                {photoButton}
                                <button
                                  type="button"
                                  className="routes-mini-btn plain routes-icon-action routes-action-hide"
                                  title={L("경로에서 숨기기", "Hide from route")}
                                  aria-label={L("경로에서 숨기기", "Hide from route")}
                                  onClick={() =>
                                    setPendingHide(
                                      stop
                                        ? { label: node.label, subIds: stop.subIds }
                                        : { label: node.label, customStopId: node.customStop!.id },
                                    )
                                  }
                                >
                                  <EyeOff size={13} />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {!isBlockEditing && locationButton}
                        {isInsertOpen && insertDraft && (
                          <div className={insertDraft.stopKind === "photo" ? "routes-insert-card is-photo-card" : "routes-insert-card"}>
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
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    missingSpeciesKeys,
    onUploadFile,
    beforeKey,
    beforeFirstOpen,
    firstStop,
    insertDraft,
    tripGroups,
    routePhotos,
    stopIndices,
    editingBlockKey,
    speedEditorBlockKey,
    selectedNodeId,
    visitsById,
    schedule,
    story.stops,
    edits.home,
    edits.customStops,
    edits.photoCues,
    photoDurationSec,
    checklists,
    isKo,
    lang,
    playbackPlan,
    viewMode,
    mediaSpeciesIndex,
    activeLookup,
  ]);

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
      <input
        hidden
        ref={draftInputRef}
        type="file"
        accept=".json,application/json"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleLoadDraft(file);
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
                {L("시작점 지정", "Set start")}
                <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" style={{ flexShrink: 0 }} aria-hidden="true">
                  <path d="M1.5 3h7L5 7.5z" />
                </svg>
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
                      <label htmlFor="routes-photo-scale">{L("사진 크기", "Photo size")}</label>
                      <button
                        type="button"
                        className={Math.abs(photoScale - 1) > 0.001 ? "routes-slider-val is-modified" : "routes-slider-val"}
                        title={L("100%로 초기화", "Reset to 100%")}
                        onClick={() => setPhotoScale(1)}
                      >
                        {Math.round(photoScale * 100)}%
                        {Math.abs(photoScale - 1) > 0.001 && <RotateCcw size={10} aria-hidden="true" />}
                      </button>
                    </div>
                    <input
                      id="routes-photo-scale"
                      type="range"
                      min={ROUTE_PHOTO_SCALE_MIN}
                      max={ROUTE_PHOTO_SCALE_MAX}
                      step={0.1}
                      value={photoScale}
                      onChange={e => setPhotoScale(Number(e.target.value))}
                    />
                  </div>

                  <div className="routes-slider-field">
                    <div className="routes-slider-head">
                      <label htmlFor="routes-hud-width">{L("상단 박스 너비", "Info box width")}</label>
                      <button
                        type="button"
                        className={Math.abs(hudWidthScale - 1) > 0.001 ? "routes-slider-val is-modified" : "routes-slider-val"}
                        title={L("100%로 초기화", "Reset to 100%")}
                        onClick={() => setHudWidthScale(1)}
                      >
                        {Math.round(hudWidthScale * 100)}%
                        {Math.abs(hudWidthScale - 1) > 0.001 && <RotateCcw size={10} aria-hidden="true" />}
                      </button>
                    </div>
                    <input
                      id="routes-hud-width"
                      type="range"
                      min={ROUTE_HUD_WIDTH_MIN}
                      max={ROUTE_HUD_WIDTH_MAX}
                      step={0.05}
                      value={hudWidthScale}
                      onChange={e => setHudWidthScale(Number(e.target.value))}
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

                <div className="routes-font-row" role="group" aria-label={L("임시 저장 및 불러오기", "Save or load draft")}>
                  <span className="routes-font-label">{L("편집 임시 저장", "Edit draft")}</span>
                  <div className="routes-draft-actions">
                    <button
                      type="button"
                      className="routes-mini-btn"
                      disabled={!!videoState}
                      onClick={handleSaveDraft}
                    >
                      <Download size={13} aria-hidden="true" />
                      {L("파일로 저장", "Save file")}
                    </button>
                    <button
                      type="button"
                      className="routes-mini-btn"
                      disabled={!!videoState}
                      onClick={() => {
                        setShowSettingsMenu(false);
                        draftInputRef.current?.click();
                      }}
                    >
                      <FolderOpen size={13} aria-hidden="true" />
                      {L("불러오기", "Load file")}
                    </button>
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
              {L("저장 & 공유", "Save & Share")}
            </button>
          )}
        </div>
      </div>

      {draftNotice && (
        <div
          className={draftNotice.kind === "error" ? "routes-draft-notice is-error" : "routes-draft-notice"}
          role={draftNotice.kind === "error" ? "alert" : "status"}
        >
          <span>{draftNotice.text}</span>
          <button
            type="button"
            className="routes-mini-btn plain"
            aria-label={L("닫기", "Close")}
            onClick={() => setDraftNotice(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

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
            {L("저장 & 공유", "Save & Share")}
          </button>
        )}
      </div>

      <div className="routes-split">
        {/* Left pane: Editor */}
        {editorPane}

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
                    const scrollableTouch = !pickTarget && e.pointerType === "touch" && stageRef.current?.hasAttribute("data-scroll");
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

              {!fullscreen && reelsGuide && playbackPlan && finaleFadeU < 0.99 && [
                { id: "info", box: hudBox, move: moveHud, reset: setHudPosition,
                  label: L("정보 박스 이동 · 드래그 또는 방향키", "Move info box by dragging or using arrow keys") },
                { id: "photo", box: photoBox, move: movePhoto, reset: setPhotoPosition,
                  label: isWidescreen
                    ? L("오른쪽 사진 영역(2장) 이동 · 드래그 또는 방향키", "Move right 2-photo area by dragging or using arrow keys")
                    : L("사진 이동 · 드래그 또는 방향키", "Move photo by dragging or using arrow keys") },
                ...(photoLeftBox
                  ? [{
                      id: "photo-left",
                      box: photoLeftBox,
                      move: movePhotoLeft,
                      reset: setPhotoLeftPosition,
                      label: L("왼쪽 사진 영역(2장) 이동 · 드래그 또는 방향키", "Move left 2-photo area by dragging or using arrow keys"),
                    }]
                  : []),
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
                  {id === "photo" && !hasActivePhotoImage && (
                    isWidescreen ? (
                      <span className="routes-photo-placeholder is-split">
                        <span>{L("오른쪽 1", "Right 1")}</span>
                        <span>{L("오른쪽 2", "Right 2")}</span>
                      </span>
                    ) : (
                      <span className="routes-photo-placeholder">
                        {L("사진", "Photo")}
                        {Math.abs(photoScale - 1) > 0.001 ? ` (${Math.round(photoScale * 100)}%)` : ""}
                      </span>
                    )
                  )}
                  {id === "photo-left" && !hasActivePhotoImage && (
                    <span className="routes-photo-placeholder is-split">
                      <span>{L("왼쪽 1", "Left 1")}</span>
                      <span>{L("왼쪽 2", "Left 2")}</span>
                    </span>
                  )}
                  <Move size={16} aria-hidden="true" />
                </button>
              ))}

              {!fullscreen && reelsGuide && playbackPlan && finaleFadeU < 0.99 && (
                (["left", "right"] as const).map(side => (
                  <button
                    key={`hud-resize-${side}`}
                    type="button"
                    className="routes-hud-edge-resize"
                    aria-label={
                      side === "left"
                        ? L("상단 박스 왼쪽 너비 조절 · 드래그 또는 방향키", "Resize info box from left edge")
                        : L("상단 박스 오른쪽 너비 조절 · 드래그 또는 방향키", "Resize info box from right edge")
                    }
                    title={L("좌우 드래그로 너비 조절 · 두 번 클릭해 100%로 초기화", "Drag horizontally to resize · Double-click to reset")}
                    style={{
                      left: (100 * (side === "left" ? hudBox.x : hudBox.x + hudBox.width) / aspectSpec.logW) + "%",
                      top: (100 * (hudBox.y + hudBox.height / 2) / aspectSpec.logH) + "%",
                    }}
                    onPointerDown={e => {
                      if (!e.isPrimary || e.button !== 0) return;
                      hudResize.current = {
                        pointer: e.pointerId,
                        side,
                        startClientX: e.clientX,
                        startWidth: hudBox.width,
                        startX: hudBox.x,
                        startY: hudBox.y,
                        baseWidth: hudBox.baseWidth,
                        hadPosition: Boolean(hudPosition),
                      };
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setPlaying(false);
                    }}
                    onPointerMove={e => {
                      const drag = hudResize.current;
                      if (!drag || drag.pointer !== e.pointerId || !overlayRef.current) return;
                      const rect = overlayRef.current.getBoundingClientRect();
                      const dxLog = ((e.clientX - drag.startClientX) * aspectSpec.logW) / Math.max(1, rect.width);
                      const deltaW = drag.hadPosition
                        ? drag.side === "right"
                          ? dxLog
                          : -dxLog
                        : drag.side === "right"
                          ? dxLog * 2
                          : -dxLog * 2;
                      const rawScale = (drag.startWidth + deltaW) / Math.max(1, drag.baseWidth);
                      const nextScale =
                        Math.round(Math.max(ROUTE_HUD_WIDTH_MIN, Math.min(ROUTE_HUD_WIDTH_MAX, rawScale)) * 50) / 50;
                      setHudWidthScale(nextScale);
                      if (drag.hadPosition && drag.side === "left") {
                        const nextBounds = routeHudBounds(
                          aspectSpec,
                          hudInset,
                          fontScale,
                          { x: drag.startX + (drag.startWidth - Math.round(drag.baseWidth * nextScale)), y: drag.startY },
                          nextScale,
                        );
                        setHudPosition({ x: nextBounds.x, y: nextBounds.y });
                      }
                    }}
                    onLostPointerCapture={() => { hudResize.current = null; }}
                    onDoubleClick={() => setHudWidthScale(1)}
                    onKeyDown={e => {
                      const step = e.shiftKey ? 0.1 : 0.05;
                      const grow = side === "right" ? e.key === "ArrowRight" : e.key === "ArrowLeft";
                      const shrink = side === "right" ? e.key === "ArrowLeft" : e.key === "ArrowRight";
                      if (!grow && !shrink) return;
                      e.preventDefault();
                      setHudWidthScale(cur =>
                        Math.round(
                          Math.max(ROUTE_HUD_WIDTH_MIN, Math.min(ROUTE_HUD_WIDTH_MAX, cur + (grow ? step : -step))) * 50,
                        ) / 50,
                      );
                    }}
                  />
                ))
              )}

              {!fullscreen && reelsGuide && playbackPlan && finaleFadeU < 0.99 && (
                [photoBox, ...(photoLeftBox ? [photoLeftBox] : [])].map((rBox, idx) => (
                  <button
                    key={idx === 0 ? "photo-resize-main" : "photo-resize-left"}
                    type="button"
                    className="routes-hud-resize"
                    aria-label={L("사진 크기 조절 · 드래그 또는 방향키", "Resize photo by dragging or using arrow keys")}
                    title={L("드래그로 크기 조절 · 두 번 클릭해 100%로 초기화", "Drag to resize · Double-click to reset to 100%")}
                    style={{
                      left: (100 * (rBox.x + rBox.width) / aspectSpec.logW) + "%",
                      top: (100 * (rBox.y + rBox.height) / aspectSpec.logH) + "%",
                    }}
                    onPointerDown={e => {
                      if (!e.isPrimary || e.button !== 0 || !overlayRef.current) return;
                      const rect = overlayRef.current.getBoundingClientRect();
                      const boxW = Math.max(24, (rBox.width / aspectSpec.logW) * rect.width);
                      const boxH = Math.max(24, (rBox.height / aspectSpec.logH) * rect.height);
                      photoResize.current = {
                        pointer: e.pointerId,
                        startX: e.clientX,
                        startY: e.clientY,
                        startScale: photoScale,
                        boxW,
                        boxH,
                      };
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setPlaying(false);
                    }}
                    onPointerMove={e => {
                      const drag = photoResize.current;
                      if (!drag || drag.pointer !== e.pointerId) return;
                      const dx = e.clientX - drag.startX;
                      const dy = e.clientY - drag.startY;
                      const denom = Math.max(1, drag.boxW * drag.boxW + drag.boxH * drag.boxH);
                      const ratio = 1 + (dx * drag.boxW + dy * drag.boxH) / denom;
                      const next = Math.round(
                        Math.max(ROUTE_PHOTO_SCALE_MIN, Math.min(ROUTE_PHOTO_SCALE_MAX, drag.startScale * ratio)) * 50,
                      ) / 50;
                      setPhotoScale(next);
                    }}
                    onLostPointerCapture={() => { photoResize.current = null; }}
                    onDoubleClick={() => setPhotoScale(1)}
                    onKeyDown={e => {
                      const step = e.shiftKey ? 0.2 : 0.05;
                      const delta =
                        e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "+" || e.key === "="
                          ? step
                          : e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "-"
                            ? -step
                            : 0;
                      if (!delta) return;
                      e.preventDefault();
                      setPhotoScale(cur =>
                        Math.round(Math.max(ROUTE_PHOTO_SCALE_MIN, Math.min(ROUTE_PHOTO_SCALE_MAX, cur + delta)) * 20) / 20,
                      );
                    }}
                  >
                    <Maximize2 size={12} aria-hidden="true" />
                  </button>
                ))
              )}

              {pickTarget && (
                <>
                  <div className="routes-pick-banner" role="status" onClick={e => e.stopPropagation()}>
                    <Crosshair size={14} />
                    <span>{isKo ? `지도에서 [${pickLabel}] 클릭` : `Click [${pickLabel}]`}</span>
                    <button type="button" onClick={() => { setPickTarget(null); setMobilePane("list"); }}>
                      {L("취소", "Cancel")}
                    </button>
                  </div>
                  <div
                    className="routes-pick-zoom"
                    role="group"
                    aria-label={L("지도 확대·축소", "Zoom map")}
                    onPointerDown={e => e.stopPropagation()}
                    onClick={e => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      aria-label={L("지도 확대", "Zoom in")}
                      title={L("확대", "Zoom in")}
                      onClick={() => {
                        if (viewMode === "globe") {
                          const canvas = globeCanvasRef.current;
                          const w = Math.max(1, canvas?.clientWidth || aspectSpec.logW);
                          const h = Math.max(1, canvas?.clientHeight || aspectSpec.logH);
                          const maxD = zoomToGlobeDistance(0.2, 0, w, h);
                          const cur = globeCamRef.current;
                          cur.camD = Math.max(1.0025, Math.min(maxD, 1 + (cur.camD - 1) * 0.55));
                          setGlobeTick(t => t + 1);
                        } else {
                          const m = mapRef.current;
                          if (m) m.setZoom(Math.min(MAP_STYLES[mapStyle].maxZoom, m.getZoom() + 1), { animate: false });
                        }
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      aria-label={L("지도 축소", "Zoom out")}
                      title={L("축소", "Zoom out")}
                      onClick={() => {
                        if (viewMode === "globe") {
                          const canvas = globeCanvasRef.current;
                          const w = Math.max(1, canvas?.clientWidth || aspectSpec.logW);
                          const h = Math.max(1, canvas?.clientHeight || aspectSpec.logH);
                          const maxD = zoomToGlobeDistance(0.2, 0, w, h);
                          const cur = globeCamRef.current;
                          cur.camD = Math.max(1.0025, Math.min(maxD, 1 + (cur.camD - 1) * 1.75));
                          setGlobeTick(t => t + 1);
                        } else {
                          const m = mapRef.current;
                          if (m) m.setZoom(Math.max(0.8, m.getZoom() - 1), { animate: false });
                        }
                      }}
                    >
                      −
                    </button>
                  </div>
                </>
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
              <button
                type="button"
                className="tab-icon-btn"
                title={
                  aspectRatio === "9:16"
                    ? reelsGuide
                      ? L("릴스 가이드 · 위치 편집 숨기기", "Hide Reels guide & layout edit")
                      : L("릴스 가이드 · 박스·사진 위치 편집", "Reels guide & edit box/photo layout")
                    : reelsGuide
                      ? L("박스·사진 위치 편집 닫기", "Close box & photo layout edit")
                      : L("박스·사진 위치·크기 편집", "Edit box & photo position & size")
                }
                aria-label={
                  aspectRatio === "9:16"
                    ? reelsGuide
                      ? L("릴스 가이드 · 위치 편집 숨기기", "Hide Reels guide & layout edit")
                      : L("릴스 가이드 · 박스·사진 위치 편집", "Reels guide & edit box/photo layout")
                    : reelsGuide
                      ? L("박스·사진 위치 편집 닫기", "Close box & photo layout edit")
                      : L("박스·사진 위치·크기 편집", "Edit box & photo position & size")
                }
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
              {reelsGuide && (hudPosition || photoPosition || photoLeftPosition || Math.abs(photoScale - 1) > 0.001 || Math.abs(hudWidthScale - 1) > 0.001) && (
                <button type="button" className="tab-icon-btn"
                  title={L("정보 박스와 사진 위치·크기 초기화", "Reset info box and photo position & size")}
                  aria-label={L("정보 박스와 사진 위치·크기 초기화", "Reset info box and photo position & size")}
                  onClick={() => { setHudPosition(undefined); setPhotoPosition(undefined); setPhotoLeftPosition(undefined); setPhotoScale(1); setHudWidthScale(1); }}>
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
        {canUndo && !videoState && !fullscreen && mobilePane === "list" && (
          <button
            type="button"
            className="tab-icon-btn routes-mobile-undo-fab"
            title={L("실행 취소", "Undo")}
            aria-label={L("실행 취소", "Undo")}
            onClick={() => stepHistory("undo")}
          >
            <Undo2 size={17} />
          </button>
        )}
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
      <dialog
        ref={hideDialogRef}
        className="route-confirm-dialog"
        aria-label={L("일정 숨기기 확인", "Hide stop confirmation")}
        onClose={() => setPendingHide(null)}
        onClick={e => {
          if (e.target === e.currentTarget) setPendingHide(null);
        }}
      >
        {pendingHide && (
          <div className="route-confirm-body">
            <p className="route-confirm-msg">
              {L("이 일정을 경로에서 숨길까요?", "Hide this stop from the route?")}
            </p>
            <p className="route-confirm-sub">{pendingHide.label}</p>
            <div className="route-confirm-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  if (pendingHide.subIds) handleHideStop(pendingHide.subIds);
                  else if (pendingHide.customStopId) handleHideCustomStop(pendingHide.customStopId);
                  setPendingHide(null);
                }}
              >
                {L("예", "Yes")}
              </button>
              <button type="button" onClick={() => setPendingHide(null)}>
                {L("아니오", "No")}
              </button>
            </div>
          </div>
        )}
      </dialog>
      <dialog
        ref={unblockDialogRef}
        className="route-confirm-dialog"
        aria-label={L("블록 해제 확인", "Ungroup block confirmation")}
        onClose={() => setPendingUnblock(null)}
        onClick={e => {
          if (e.target === e.currentTarget) setPendingUnblock(null);
        }}
      >
        {pendingUnblock && (
          <div className="route-confirm-body">
            <p className="route-confirm-msg">
              {L("그룹을 전부 해제할까요?", "Ungroup all stops in this block?")}
            </p>
            <p className="route-confirm-sub">
              {isKo
                ? `${pendingUnblock.count}개 일정이 개별 일정으로 나뉩니다.`
                : `All ${pendingUnblock.count} stops in this block will be separated.`}
            </p>
            <div className="route-confirm-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  handleUnlinkTransitions(pendingUnblock.nodes);
                  setPendingUnblock(null);
                }}
              >
                {L("예", "Yes")}
              </button>
              <button type="button" onClick={() => setPendingUnblock(null)}>
                {L("아니오", "No")}
              </button>
            </div>
          </div>
        )}
      </dialog>
      <dialog
        ref={mergeDialogRef}
        className="route-confirm-dialog"
        aria-label={L("그룹 합치기 확인", "Merge groups confirmation")}
        onClose={() => setPendingMerge(null)}
        onClick={e => {
          if (e.target === e.currentTarget) {
            setPendingMerge(null);
            setEditingBlockKey(null);
          }
        }}
      >
        {pendingMerge && (
          <div className="route-confirm-body">
            <p className="route-confirm-msg">
              {L("그룹을 합칠까요?", "Merge these groups?")}
            </p>
            <p className="route-confirm-sub">
              {isKo
                ? `선택한 구간의 ${pendingMerge.count}개 일정이 하나의 그룹으로 합쳐집니다.`
                : `${pendingMerge.count} stops across this range will be merged into one group.`}
            </p>
            <div className="route-confirm-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  handleMergeGroups(pendingMerge.firstNodes, pendingMerge.secondNodes);
                  setPendingMerge(null);
                }}
              >
                {L("예", "Yes")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingMerge(null);
                  setEditingBlockKey(null);
                }}
              >
                {L("아니오", "No")}
              </button>
            </div>
          </div>
        )}
      </dialog>
      <dialog
        ref={photoSaveDialogRef}
        className="route-confirm-dialog"
        aria-label={L("사진 저장 확인", "Save photo confirmation")}
        onClose={() => setPendingPhotoSavePrompt(false)}
        onClick={e => {
          if (e.target === e.currentTarget) setPendingPhotoSavePrompt(false);
        }}
      >
        {pendingPhotoSavePrompt && (
          <div className="route-confirm-body">
            <p className="route-confirm-msg">
              {L("저장할까요?", "Save changes?")}
            </p>
            <p className="route-confirm-sub">
              {!canSavePhotoDraft && insertDraft?.editingCueId
                ? L("선택된 사진이 없어 저장하면 사진 블록이 삭제됩니다.", "No photos left — saving will delete this photo block.")
                : L("편집 중인 사진 변경사항이 아직 저장되지 않았습니다.", "Your photo changes have not been saved yet.")}
            </p>
            <div className="route-confirm-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setPendingPhotoSavePrompt(false);
                  if (canSavePhotoDraft) {
                    handleConfirmPhoto();
                  } else if (insertDraft?.editingCueId) {
                    handleDeletePhotoCueById(insertDraft.editingCueId);
                  } else {
                    setInsertDraft(null);
                  }
                }}
              >
                {L("저장", "Save")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingPhotoSavePrompt(false);
                  setInsertDraft(null);
                }}
              >
                {L("저장 안 함", "Discard")}
              </button>
            </div>
          </div>
        )}
      </dialog>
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
