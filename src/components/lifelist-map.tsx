import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Bird,
  Check,
  Download,
  ExternalLink,
  Film,
  Filter,
  Layers,
  LocateFixed,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import { coordsForRegion } from "../lib/region-coords";
import {
  getCachedSizeDict,
  loadSizeDict,
  medianSizeCm,
  relativeSizeFactor,
  speciesSizeCm,
  type SizeDict,
} from "../lib/species-sizes";
import { loadNumberPref, loadPref, savePref } from "../lib/prefs";
import { containRect, loadCorsStickerImage } from "../lib/sticker-loader";
import {
  canExportVideo,
  computeVideoTimings,
  easeOutCubic,
  encodeCanvasVideo,
  fitVideoDims,
  popScaleCurve,
  shareFileIfPossible,
  triggerBlobDownload,
  type VideoAbortHandle,
} from "../lib/video-export";
import { VideoDurationDialog } from "./video-duration-dialog";
import { useLang } from "../lib/i18n";
import type { SummarySpecies } from "./lifelist-summary";

const CANVAS_MODE_THRESHOLD = 150;
const SPRITE_CACHE_PX = 160;

type GeoPoint = { lat: number; lon: number; exact: boolean };
type MapStyleId = "blank" | "opentopo" | "worldTopo" | "natgeo" | "terrain" | "satellite" | "soft" | "osm";
type FamilyOption = {
  key: string;
  index: number;
  korean?: string;
  english?: string;
  scientific?: string;
  count: number;
  iconUrls: { cdnUrl: string; rawUrl: string } | null;
};

function FamilyStickerIcon({
  urls,
  label,
}: {
  urls: { cdnUrl: string; rawUrl: string } | null;
  label: string;
}) {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    setStage(0);
  }, [urls?.cdnUrl, urls?.rawUrl]);

  if (!urls || stage === 2) {
    return (
      <span className="family-filter-icon-fallback" aria-hidden="true">
        <Bird size={18} />
      </span>
    );
  }
  return (
    <img
      src={stage === 0 ? urls.cdnUrl : urls.rawUrl}
      alt={label}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setStage(prev => (prev === 0 ? 1 : 2))}
    />
  );
}

const MAP_STYLE_KEY = "lifer-atlas-map-style-v1";
const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>';
const ESRI_ATTR = "Tiles &copy; Esri";

const OPENTOPO_ATTR =
  'Map data: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>, SRTM | Style: &copy; <a href="https://opentopomap.org" target="_blank" rel="noreferrer">OpenTopoMap</a>';

const PREVIEW_TILE = { z: 6, x: 54, y: 25 };

function previewTileUrl(cfg: { url: string; subdomains?: string }) {
  return cfg.url
    .replace("{s}", cfg.subdomains?.[0] ?? "a")
    .replace("{z}", String(PREVIEW_TILE.z))
    .replace("{x}", String(PREVIEW_TILE.x))
    .replace("{y}", String(PREVIEW_TILE.y));
}

const MAP_STYLES: Record<
  MapStyleId,
  {
    labelKo: string;
    labelEn: string;
    descKo: string;
    descEn: string;
    url: string;
    attribution: string;
    maxZoom: number;
    maxNativeZoom?: number;
    subdomains?: string;
  }
> = {
  blank: {
    labelKo: "미니멀 백지도",
    labelEn: "Minimal Light",
    descKo: "새 스티커가 돋보이는 깔끔한 배경",
    descEn: "Clean canvas that highlights bird stickers",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 16,
  },
  opentopo: {
    labelKo: "아웃도어 지형도",
    labelEn: "Outdoor Topo",
    descKo: "등고선과 산악 지형 강조",
    descEn: "Contour lines and mountain topography",
    url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
    attribution: OPENTOPO_ATTR,
    maxZoom: 18,
    maxNativeZoom: 17,
    subdomains: "abc",
  },
  worldTopo: {
    labelKo: "컬러 지형도",
    labelEn: "Color Topo",
    descKo: "지형·도로·지명이 균형 잡힌 지도",
    descEn: "Balanced terrain, roads, and place names",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 18,
  },
  natgeo: {
    labelKo: "내셔널 지오그래픽",
    labelEn: "National Geographic",
    descKo: "클래식 세계 지도·해양 색감",
    descEn: "Classic world atlas & ocean palette",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri — National Geographic, Esri, DeLorme, NAVTEQ",
    maxZoom: 16,
    maxNativeZoom: 12,
  },
  terrain: {
    labelKo: "자연 지형도",
    labelEn: "Natural Terrain",
    descKo: "지명 없이 부드러운 음영 지형",
    descEn: "Shaded physical terrain without labels",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Terrain_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 13,
  },
  satellite: {
    labelKo: "위성 지도",
    labelEn: "Satellite",
    descKo: "실제 위성 항공 사진",
    descEn: "High-resolution satellite imagery",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics",
    maxZoom: 18,
  },
  soft: {
    labelKo: "부드러운 지도",
    labelEn: "Soft Map",
    descKo: "채도를 낮춘 편안한 도로 지도",
    descEn: "Muted road map with gentle contrast",
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: 19,
  },
  osm: {
    labelKo: "OpenStreetMap",
    labelEn: "OpenStreetMap",
    descKo: "표준 도로·지명 상세 지도",
    descEn: "Detailed standard street & place map",
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: 19,
  },
};

const DEFAULT_REST_GAP = 1.5;
const DEFAULT_REST_SCALE = 100;
const DEFAULT_HOVER_GAP = 0.75;

function loadMapStyle(): MapStyleId {
  if (typeof window === "undefined") return "blank";
  try {
    const saved = localStorage.getItem(MAP_STYLE_KEY);
    if (saved && saved in MAP_STYLES) return saved as MapStyleId;
  } catch {}
  return "blank";
}

// Shift western-hemisphere longitudes (< -30°W, mid-Atlantic) by +360° so the
// map stays contiguous around the Pacific Ocean (~150°E center).
const PACIFIC_SPLIT_LON = -30;

function toPacificLon(lon: number): number {
  let wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  if (wrapped < PACIFIC_SPLIT_LON) wrapped += 360;
  return wrapped;
}

type MapVideoState =
  | { phase: "prep"; loaded: number; total: number }
  | { phase: "record"; progress: number };

type SavedMapVideo = {
  url: string;
  file: File;
  filename: string;
};

function loadCorsMapTile(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function buildTileUrl(cfg: { url: string; subdomains?: string }, z: number, x: number, y: number): string {
  const subs = cfg.subdomains;
  const s = subs ? subs[Math.abs(x + y) % subs.length] : "a";
  return cfg.url
    .replace("{s}", s)
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

function drawRoundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function formatHudDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return iso.replaceAll("-", ".");
}

type Cluster = {
  id: string;
  lat: number;
  lon: number;
  items: SummarySpecies[];
  lead: SummarySpecies;
  exact: boolean;
};

export default function LifeListMap({
  items,
  country,
  year,
  mobileApp,
  settingsOpen = false,
  onToggleSettings,
  onCloseSettings,
  fullscreen,
  onFullscreenChange,
}: {
  items: SummarySpecies[];
  country: string;
  year: string;
  mobileApp: boolean;
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
  onCloseSettings?: () => void;
  fullscreen: boolean;
  onFullscreenChange: (v: boolean) => void;
}) {
  const { lang, isKo, L } = useLang();
  const panelRef = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const tileRef = useRef<Leaflet.TileLayer | null>(null);
  const layerRef = useRef<Leaflet.LayerGroup | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasOriginRef = useRef<{ latLng: Leaflet.LatLng; zoom: number } | null>(null);
  const canvasModeRef = useRef(false);
  const hitTargetsRef = useRef<{ cluster: Cluster; lat: number; lon: number; hitR: number }[]>([]);
  const spriteCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const [dict, setDict] = useState<StickerDict | null>(null);
  const [sizes, setSizes] = useState<SizeDict | null>(() => getCachedSizeDict());
  const [stickerSize, setStickerSize] = useState(() => Math.round(loadNumberPref("map.stickerSize", 60, 24, 120)));
  const [sizeWeight, setSizeWeight] = useState(() => Math.round(loadNumberPref("map.sizeWeight", 50, 0, 100)));
  const [restGap, setRestGap] = useState(() => loadNumberPref("map.restGap", DEFAULT_REST_GAP, 0.55, 1.8));
  const [restScale, setRestScale] = useState(() =>
    Math.round(loadNumberPref("map.restScale", DEFAULT_REST_SCALE, 30, 120)),
  );
  const [hoverGap, setHoverGap] = useState(() => loadNumberPref("map.hoverGap", DEFAULT_HOVER_GAP, 0.5, 0.75));

  const [selectedFamilies, setSelectedFamilies] = useState<string[] | null>(() =>
    loadPref<string[] | null>(
      "map.selectedFamilies",
      null,
      (v): v is string[] | null => v === null || (Array.isArray(v) && v.every(x => typeof x === "string")),
    ),
  );
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [familyQuery, setFamilyQuery] = useState("");
  const familyDialogRef = useRef<HTMLDialogElement>(null);
  const [styleModalOpen, setStyleModalOpen] = useState(false);
  const styleDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    savePref("map.stickerSize", stickerSize);
    savePref("map.sizeWeight", sizeWeight);
    savePref("map.restGap", restGap);
    savePref("map.restScale", restScale);
    savePref("map.hoverGap", hoverGap);
  }, [stickerSize, sizeWeight, restGap, restScale, hoverGap]);

  useEffect(() => {
    savePref("map.selectedFamilies", selectedFamilies);
  }, [selectedFamilies]);

  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapStyleId>(loadMapStyle);
  const [selectedCluster, setSelectedCluster] = useState<Cluster | null>(null);
  const [failed, setFailed] = useState(false);
  const [mapViewTick, setMapViewTick] = useState(0);
  const [videoState, setVideoState] = useState<MapVideoState | null>(null);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(() =>
    Math.round(loadNumberPref("map.videoDurationSec", 10, 3, 60)),
  );
  const [savedVideo, setSavedVideo] = useState<SavedMapVideo | null>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement>(null);
  const videoSaveDialogRef = useRef<HTMLDialogElement>(null);
  const videoAbortRef = useRef<VideoAbortHandle | null>(null);

  const closeVideoSaveDialog = useCallback(() => {
    setSavedVideo(prev => {
      if (prev) {
        try {
          URL.revokeObjectURL(prev.url);
        } catch {}
      }
      return null;
    });
  }, []);

  useEffect(() => {
    const el = videoSaveDialogRef.current;
    if (!el) return;
    if (savedVideo && !el.open) el.showModal();
    else if (!savedVideo && el.open) el.close();
  }, [savedVideo]);

  useEffect(() => {
    return () => {
      if (videoAbortRef.current) {
        videoAbortRef.current.cancelled = true;
        videoAbortRef.current.stop?.();
        videoAbortRef.current = null;
      }
      setSavedVideo(prev => {
        if (prev) {
          try {
            URL.revokeObjectURL(prev.url);
          } catch {}
        }
        return null;
      });
    };
  }, []);

  useEffect(() => {
    const el = familyDialogRef.current;
    if (!el) return;
    if (familyModalOpen && !el.open) el.showModal();
    else if (!familyModalOpen && el.open) el.close();
  }, [familyModalOpen]);

  useEffect(() => {
    const el = styleDialogRef.current;
    if (!el) return;
    if (styleModalOpen && !el.open) el.showModal();
    else if (!styleModalOpen && el.open) el.close();
  }, [styleModalOpen]);

  useEffect(() => {
    loadStickerDict().then(loaded => {
      if (loaded) setDict(loaded);
    });
    loadSizeDict().then(loaded => {
      if (loaded) setSizes(loaded);
    });
  }, []);

  useEffect(() => {
    savePref("map.videoDurationSec", videoDurationSec);
  }, [videoDurationSec]);

  useEffect(() => {
    const syncNative = () => {
      if (!document.fullscreenElement && panelRef.current?.dataset.nativeFs === "1") {
        delete panelRef.current.dataset.nativeFs;
        onFullscreenChange(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (familyModalOpen || styleModalOpen || videoModalOpen) return;
        if (groupMenuOpen) {
          setGroupMenuOpen(false);
          return;
        }
        if (settingsOpen) {
          onCloseSettings?.();
          return;
        }
        if (fullscreen && !document.fullscreenElement) onFullscreenChange(false);
      }
    };
    document.addEventListener("fullscreenchange", syncNative);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", syncNative);
      window.removeEventListener("keydown", onKey);
    };
  }, [fullscreen, familyModalOpen, styleModalOpen, videoModalOpen, settingsOpen, groupMenuOpen, onFullscreenChange, onCloseSettings]);

  // Sync browser Fullscreen API when fullscreen prop changes
  useEffect(() => {
    const el = panelRef.current;
    if (fullscreen) {
      if (el?.requestFullscreen && document.fullscreenElement !== el) {
        el.requestFullscreen()
          .then(() => {
            if (el) el.dataset.nativeFs = "1";
          })
          .catch(() => {
            // Fixed full-viewport CSS fallback (e.g., iOS Safari)
          });
      }
    } else {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      if (el) delete el.dataset.nativeFs;
    }
    setGroupMenuOpen(false);
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 60);
    return () => window.clearTimeout(timer);
  }, [fullscreen]);

  useEffect(() => {
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 60);
    return () => window.clearTimeout(timer);
  }, [settingsOpen]);

  useEffect(() => {
    if (!settingsOpen) setGroupMenuOpen(false);
  }, [settingsOpen]);

  useEffect(
    () => () => {
      if (panelRef.current && document.fullscreenElement === panelRef.current) {
        document.exitFullscreen().catch(() => {});
      }
    },
    [],
  );

  const baseLocated = useMemo(() => {
    const filtered = year ? items.filter(i => i.date?.slice(0, 4) === year) : items;
    const out: { item: SummarySpecies; point: GeoPoint }[] = [];
    for (const item of filtered) {
      if (typeof item.lat === "number" && typeof item.lon === "number") {
        out.push({ item, point: { lat: item.lat, lon: toPacificLon(item.lon), exact: true } });
        continue;
      }
      const reg = coordsForRegion(item.sp);
      if (reg) {
        out.push({ item, point: { lat: reg[0], lon: toPacificLon(reg[1]), exact: false } });
      }
    }
    return out;
  }, [items, year]);

  const familyOptions = useMemo<FamilyOption[]>(() => {
    const mapByKey = new Map<string, FamilyOption>();
    const sorted = [...baseLocated].sort((a, b) => {
      const ao = a.item.taxonOrder ?? Number.POSITIVE_INFINITY;
      const bo = b.item.taxonOrder ?? Number.POSITIVE_INFINITY;
      return ao !== bo ? ao - bo : a.item.displayName.localeCompare(b.item.displayName, lang);
    });
    for (const { item } of sorted) {
      const fam = item.family;
      const key = fam ? String(fam.index) : "other";
      const urls = dict ? stickerUrlsForCode(dict, item.code) : null;
      const existing = mapByKey.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.iconUrls && urls) existing.iconUrls = urls;
      } else {
        mapByKey.set(key, {
          key,
          index: fam ? fam.index : Number.POSITIVE_INFINITY,
          korean: fam ? (isKo && fam.korean ? fam.korean : undefined) : L("기타 · 미분류", "Other / Unclassified"),
          english: fam?.english || undefined,
          scientific: fam?.scientific || undefined,
          count: 1,
          iconUrls: urls,
        });
      }
    }
    return [...mapByKey.values()].sort((a, b) => {
      if (a.index !== b.index) return a.index - b.index;
      const al = a.korean || a.english || a.scientific || "";
      const bl = b.korean || b.english || b.scientific || "";
      return al.localeCompare(bl, lang);
    });
  }, [baseLocated, dict, isKo, lang, L]);

  const selectedFamilySet = useMemo(
    () => (selectedFamilies === null ? null : new Set(selectedFamilies)),
    [selectedFamilies],
  );

  const checkedFamilyCount = useMemo(() => {
    if (selectedFamilySet === null) return familyOptions.length;
    let count = 0;
    for (const f of familyOptions) {
      if (selectedFamilySet.has(f.key)) count++;
    }
    return count;
  }, [familyOptions, selectedFamilySet]);

  const isFamilyFiltered = selectedFamilySet !== null && checkedFamilyCount < familyOptions.length;

  const visibleFamilyOptions = useMemo(() => {
    const q = familyQuery.trim().toLowerCase();
    if (!q) return familyOptions;
    return familyOptions.filter(
      f =>
        (f.korean && f.korean.toLowerCase().includes(q)) ||
        (f.english && f.english.toLowerCase().includes(q)) ||
        (f.scientific && f.scientific.toLowerCase().includes(q)),
    );
  }, [familyOptions, familyQuery]);

  const toggleFamily = (key: string) => {
    setSelectedCluster(null);
    setSelectedFamilies(prev => {
      if (prev === null) {
        return familyOptions.map(f => f.key).filter(k => k !== key);
      }
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      if (familyOptions.length > 0 && familyOptions.every(f => next.has(f.key))) {
        return null;
      }
      return [...next];
    });
  };

  const selectAllFamilies = () => {
    setSelectedCluster(null);
    setSelectedFamilies(null);
  };

  const clearAllFamilies = () => {
    setSelectedCluster(null);
    setSelectedFamilies([]);
  };

  const located = useMemo(() => {
    if (selectedFamilySet === null) return baseLocated;
    return baseLocated.filter(e => {
      const key = e.item.family ? String(e.item.family.index) : "other";
      return selectedFamilySet.has(key);
    });
  }, [baseLocated, selectedFamilySet]);

  const refSizeCm = useMemo(() => {
    if (!located.length) return 24;
    return medianSizeCm(located.map(e => speciesSizeCm(sizes, e.item.code)));
  }, [located, sizes]);

  useLayoutEffect(() => {
    if (!host.current) return;
    const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
    const m = Leaflet.map(host.current, {
      attributionControl: true,
      zoomControl: false,
      worldCopyJump: false,
      minZoom: 0.5,
      zoomSnap: 0.25,
      zoomDelta: 1,
      wheelPxPerZoomLevel: isMac ? 20 : 32,
      wheelDebounceTime: 25,
    });
    mapRef.current = m;
    m.attributionControl.setPrefix(false);
    layerRef.current = Leaflet.layerGroup().addTo(m);

    const cv = document.createElement("canvas");
    cv.className = "lifelist-map-sticker-canvas leaflet-zoom-animated";
    cv.style.display = "none";
    m.getPanes().markerPane.appendChild(cv);
    canvasRef.current = cv;

    const findHitCluster = (pt: Leaflet.Point): Cluster | null => {
      const targets = hitTargetsRef.current;
      for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i];
        const center = m.latLngToContainerPoint([t.lat, t.lon]);
        if (Math.hypot(pt.x - center.x, pt.y - center.y) <= t.hitR) {
          return t.cluster;
        }
      }
      return null;
    };

    m.on("click", (e: Leaflet.LeafletMouseEvent) => {
      if (canvasModeRef.current) {
        const hit = findHitCluster(e.containerPoint);
        if (hit) {
          setSelectedCluster(hit);
          return;
        }
      }
      setSelectedCluster(null);
      setGroupMenuOpen(false);
    });

    m.on("mousemove", (e: Leaflet.LeafletMouseEvent) => {
      if (!canvasModeRef.current) return;
      const hit = findHitCluster(e.containerPoint);
      m.getContainer().style.cursor = hit ? "pointer" : "";
    });

    m.on("zoomanim", (e: Leaflet.ZoomAnimEvent) => {
      const origin = canvasOriginRef.current;
      if (!canvasModeRef.current || !origin || cv.width === 0) return;
      const scale = m.getZoomScale(e.zoom, origin.zoom);
      const newOrigin = m.project(e.center, e.zoom).subtract(m.getSize().divideBy(2));
      const newContainerPos = m.project(origin.latLng, e.zoom).subtract(newOrigin);
      const offset = newContainerPos.add(m.containerPointToLayerPoint([0, 0]));
      Leaflet.DomUtil.setTransform(cv, offset, scale);
    });

    const bumpView = () => setMapViewTick(t => t + 1);
    m.on("moveend", bumpView);
    m.on("zoomend", bumpView);
    m.on("resize", bumpView);
    m.setView([20, 150], 2.5, { animate: false });
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      for (const sprite of spriteCacheRef.current.values()) {
        sprite.width = 0;
        sprite.height = 0;
      }
      spriteCacheRef.current.clear();
      cv.width = 0;
      cv.height = 0;
      cv.remove();
      canvasRef.current = null;
      canvasOriginRef.current = null;
      hitTargetsRef.current = [];
      tileRef.current = null;
      m.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    setFailed(false);
    tileRef.current?.remove();
    const cfg = MAP_STYLES[mapStyle];
    const layer = Leaflet.tileLayer(cfg.url, {
      maxZoom: cfg.maxZoom,
      ...(cfg.maxNativeZoom ? { maxNativeZoom: cfg.maxNativeZoom } : {}),
      ...(cfg.subdomains ? { subdomains: cfg.subdomains } : {}),
      attribution: cfg.attribution,
    });
    layer.on("tileerror", () => setFailed(true));
    layer.on("tileload", () => setFailed(false));
    layer.addTo(m);
    tileRef.current = layer;
    try {
      localStorage.setItem(MAP_STYLE_KEY, mapStyle);
    } catch {}
  }, [mapStyle]);

  function fitView() {
    const m = mapRef.current;
    const pts = located.length ? located : baseLocated;
    if (!m || !pts.length) return;
    const pad = window.innerWidth <= 640 ? 24 : 44;
    const bounds = Leaflet.latLngBounds(pts.map(e => Leaflet.latLng(e.point.lat, e.point.lon)));
    if (bounds.isValid()) {
      m.fitBounds(bounds, { padding: [pad, pad], maxZoom: country ? 11 : 5, animate: false });
    }
  }

  const lastFitKey = useRef("");
  useEffect(() => {
    const fitKey = `${country}|${year}|${baseLocated.length}`;
    if (lastFitKey.current === fitKey) return;
    lastFitKey.current = fitKey;
    setSelectedCluster(null);
    if (baseLocated.length) fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, year, baseLocated.length]);

  const clusters = useMemo<Cluster[]>(() => {
    if (!located.length) return [];
    const buckets = new Map<string, { latSum: number; lonSum: number; exact: boolean; items: SummarySpecies[] }>();
    for (const { item, point } of located) {
      const key = item.locId
        ? `id:${item.locId.toUpperCase()}`
        : `pt:${point.lat.toFixed(4)},${point.lon.toFixed(4)}`;
      const b = buckets.get(key) ?? { latSum: 0, lonSum: 0, exact: false, items: [] };
      b.latSum += point.lat;
      b.lonSum += point.lon;
      b.exact = b.exact || point.exact;
      b.items.push(item);
      buckets.set(key, b);
    }

    const result: Cluster[] = [];
    for (const [id, b] of buckets) {
      const sorted = [...b.items].sort(
        (a, c) => (c.date || "").localeCompare(a.date || "") || a.displayName.localeCompare(c.displayName, lang),
      );
      const withSticker = dict ? sorted.find(s => Boolean(stickerUrlsForCode(dict, s.code))) : undefined;
      result.push({
        id,
        lat: b.latSum / b.items.length,
        lon: b.lonSum / b.items.length,
        items: sorted,
        lead: withSticker ?? sorted[0],
        exact: b.exact,
      });
    }
    return result;
  }, [located, dict, lang]);

  useEffect(() => {
    const layer = layerRef.current;
    const map = mapRef.current;
    const cv = canvasRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    const paddedBounds = map.getBounds().pad(0.35);
    const inViewClusters = clusters.filter(c => paddedBounds.contains([c.lat, c.lon]));
    const visibleSpeciesTotal = inViewClusters.reduce((acc, c) => acc + c.items.length, 0);

    const birdSizePx = (sp: SummarySpecies) => {
      const cm = speciesSizeCm(sizes, sp.code, refSizeCm);
      const factor = relativeSizeFactor(cm, refSizeCm, sizeWeight);
      return Math.max(14, Math.min(420, Math.round(stickerSize * factor)));
    };

    const restScaleRatio = restScale / 100;

    const layoutRosette = (cluster: Cluster) => {
      const ordered = dict
        ? [
            ...cluster.items.filter(s => Boolean(stickerUrlsForCode(dict, s.code))),
            ...cluster.items.filter(s => !stickerUrlsForCode(dict, s.code)),
          ]
        : cluster.items;

      const n = ordered.length;
      const sized = ordered
        .map(sp => {
          const sizeCm = speciesSizeCm(sizes, sp.code, refSizeCm);
          return { sp, sizeCm, sizePx: birdSizePx(sp) };
        })
        .sort((a, b) => b.sizePx - a.sizePx || b.sizeCm - a.sizeCm);

      const maxSizePx = sized.reduce((m, x) => Math.max(m, x.sizePx), stickerSize);
      const avgSizePx = sized.reduce((acc, x) => acc + x.sizePx, 0) / n;

      const restVisualBase = Math.max(12, Math.round(avgSizePx * restScaleRatio));
      const maxRestR = restVisualBase * 0.92 * restGap;
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));

      const hoverT = Math.max(0, Math.min(1, (hoverGap - 0.5) / 0.25));
      // Effective per-bird collision radius relative to sticker box size:
      // even at minimum hoverGap (0.5), birds pack snugly around each other's actual sizes with minimal overlap.
      const hoverRadiusScale = 0.42 + hoverT * 0.13;

      const itemsPos: { sp: SummarySpecies; sizePx: number; rx: number; ry: number; hx: number; hy: number }[] = [];
      if (n === 2) {
        const restOff = restVisualBase * 0.34 * restGap;
        const hoverDist = (sized[0].sizePx + sized[1].sizePx) * hoverRadiusScale;
        itemsPos.push({ ...sized[0], rx: -restOff, ry: 0, hx: -hoverDist / 2, hy: 0 });
        itemsPos.push({ ...sized[1], rx: restOff, ry: 0, hx: hoverDist / 2, hy: 0 });
      } else {
        const radii = sized.map(item => item.sizePx * hoverRadiusScale);
        const avgR = radii.reduce((acc, r) => acc + r, 0) / n;
        const hx = new Float64Array(n);
        const hy = new Float64Array(n);

        if (n === 3) {
          const restR = restVisualBase * 0.38 * restGap;
          sized.forEach((item, i) => {
            const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
            const rInit = (radii[i] + avgR) * 0.65;
            hx[i] = Math.cos(a) * rInit;
            hy[i] = Math.sin(a) * rInit;
            itemsPos.push({
              ...item,
              rx: Math.cos(a) * restR,
              ry: Math.sin(a) * restR,
              hx: hx[i],
              hy: hy[i],
            });
          });
        } else {
          const denom = Math.sqrt(n - 1);
          const minRingR = restVisualBase * 0.24 * Math.min(1, restGap);
          sized.forEach((item, i) => {
            const a = i * goldenAngle;
            const rRest = i === 0 ? 0 : Math.max(minRingR, maxRestR * (Math.sqrt(i) / denom));
            const rInit = i === 0 ? 0 : radii[0] + radii[i] + Math.sqrt(i - 1) * avgR * 0.72;
            hx[i] = Math.cos(a) * rInit;
            hy[i] = Math.sin(a) * rInit;
            itemsPos.push({
              ...item,
              rx: Math.cos(a) * rRest,
              ry: Math.sin(a) * rRest,
              hx: hx[i],
              hy: hy[i],
            });
          });
        }

        // Size-aware circle-packing relaxation:
        // pulls birds tightly inward while separating every colliding pair according to individual sizes.
        const anchorCenter = n >= 4;
        const compactPasses = n > 60 ? 18 : 36;
        const settlePasses = n > 60 ? 10 : 18;
        const totalPasses = compactPasses + settlePasses;

        for (let pass = 0; pass < totalPasses; pass++) {
          if (pass < compactPasses) {
            const pull = 0.09 * (1 - pass / compactPasses) + 0.015;
            const startIdx = anchorCenter ? 1 : 0;
            for (let i = startIdx; i < n; i++) {
              hx[i] *= 1 - pull;
              hy[i] *= 1 - pull;
            }
          }

          for (let a = 0; a < n; a++) {
            const ra = radii[a];
            for (let b = a + 1; b < n; b++) {
              const rb = radii[b];
              const minD = ra + rb;
              let dx = hx[b] - hx[a];
              let dy = hy[b] - hy[a];
              let d2 = dx * dx + dy * dy;
              if (d2 >= minD * minD) continue;
              let dist = Math.sqrt(d2);
              if (dist < 1e-4) {
                const ang = (a + b + 1) * goldenAngle;
                dx = Math.cos(ang);
                dy = Math.sin(ang);
                dist = 1;
              }
              const overlap = minD - dist;
              const nx = dx / dist;
              const ny = dy / dist;
              if (anchorCenter && a === 0) {
                hx[b] += nx * overlap;
                hy[b] += ny * overlap;
              } else {
                const wA = rb / minD;
                const wB = ra / minD;
                hx[a] -= nx * overlap * wA;
                hy[a] -= ny * overlap * wA;
                hx[b] += nx * overlap * wB;
                hy[b] += ny * overlap * wB;
              }
            }
          }

          if (!anchorCenter) {
            let cx = 0;
            let cy = 0;
            for (let i = 0; i < n; i++) {
              cx += hx[i];
              cy += hy[i];
            }
            cx /= n;
            cy /= n;
            for (let i = 0; i < n; i++) {
              hx[i] -= cx;
              hy[i] -= cy;
            }
          }
        }

        for (let i = 0; i < n; i++) {
          itemsPos[i].hx = hx[i];
          itemsPos[i].hy = hy[i];
        }
      }

      const restRadius = itemsPos.reduce((m, p) => Math.max(m, Math.hypot(p.rx, p.ry)), 0);
      const boxSize = Math.max(32, Math.ceil(restRadius * 2 + maxSizePx * restScaleRatio));
      return { itemsPos, boxSize };
    };

    // For dense views (> 150 visible species, e.g., 400-1,300 species at world zoom),
    // render EVERY sticker onto a single Retina canvas so there are no count badges,
    // no cluster merging, full crispness, and low memory (~40MB max on iOS Safari).
    if (visibleSpeciesTotal > CANVAS_MODE_THRESHOLD && cv) {
      let alive = true;
      canvasModeRef.current = true;

      const size = map.getSize();
      if (size.x <= 0 || size.y <= 0) return;

      const pad = mobileApp ? 80 : 120;
      const cssW = size.x + pad * 2;
      const cssH = size.y + pad * 2;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);

      cv.style.display = "block";
      cv.style.width = `${cssW}px`;
      cv.style.height = `${cssH}px`;
      if (cv.width !== targetW || cv.height !== targetH) {
        cv.width = targetW;
        cv.height = targetH;
      }

      const topLeft = map.containerPointToLayerPoint([-pad, -pad]);
      Leaflet.DomUtil.setPosition(cv, topLeft);
      canvasOriginRef.current = {
        latLng: map.containerPointToLatLng([-pad, -pad]),
        zoom: map.getZoom(),
      };

      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const sortedClusters = [...inViewClusters].sort((a, b) => a.items.length - b.items.length);
      const hitTargets: { cluster: Cluster; lat: number; lon: number; hitR: number }[] = [];
      type DrawTask = {
        sp: SummarySpecies;
        urls: { cdnUrl: string; rawUrl: string } | null;
        cx: number;
        cy: number;
        drawSize: number;
      };
      const drawList: DrawTask[] = [];

      for (const cluster of sortedClusters) {
        const pt = map.latLngToContainerPoint([cluster.lat, cluster.lon]);
        const cx = pt.x + pad;
        const cy = pt.y + pad;
        if (cluster.items.length === 1) {
          const sz = birdSizePx(cluster.lead);
          hitTargets.push({ cluster, lat: cluster.lat, lon: cluster.lon, hitR: Math.max(20, sz / 2) });
          drawList.push({
            sp: cluster.lead,
            urls: dict ? stickerUrlsForCode(dict, cluster.lead.code) : null,
            cx,
            cy,
            drawSize: sz,
          });
        } else {
          const { itemsPos, boxSize } = layoutRosette(cluster);
          hitTargets.push({ cluster, lat: cluster.lat, lon: cluster.lon, hitR: Math.max(20, boxSize / 2) });
          for (const p of itemsPos) {
            drawList.push({
              sp: p.sp,
              urls: dict ? stickerUrlsForCode(dict, p.sp.code) : null,
              cx: cx + p.rx,
              cy: cy + p.ry,
              drawSize: p.sizePx * restScaleRatio,
            });
          }
        }
      }
      hitTargetsRef.current = hitTargets;

      const drawFallback = (cx: number, cy: number, drawSize: number, label: string) => {
        const r = Math.max(8, (drawSize * 0.74) / 2);
        ctx.save();
        ctx.shadowColor = "rgba(15, 34, 48, 0.28)";
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = "#087e72";
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = `700 ${Math.max(8, Math.round(r * 0.62))}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, cx, cy + 0.5);
        ctx.restore();
      };

      const drawImageBox = (
        src: CanvasImageSource,
        srcW: number,
        srcH: number,
        cx: number,
        cy: number,
        drawSize: number,
      ) => {
        const fit = containRect(srcW, srcH, drawSize);
        ctx.save();
        ctx.shadowColor = "rgba(15, 34, 48, 0.34)";
        ctx.shadowBlur = 3;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 2;
        ctx.drawImage(src, cx - drawSize / 2 + fit.x, cy - drawSize / 2 + fit.y, fit.w, fit.h);
        ctx.restore();
      };

      const cache = spriteCacheRef.current;
      const maxCacheEntries = mobileApp ? 320 : 800;
      const cacheSprite = (key: string, img: HTMLImageElement) => {
        if (cache.has(key)) return;
        const side = Math.min(SPRITE_CACHE_PX, Math.max(img.naturalWidth, img.naturalHeight));
        if (side <= 0) return;
        const off = document.createElement("canvas");
        off.width = side;
        off.height = side;
        const octx = off.getContext("2d");
        if (!octx) return;
        const fit = containRect(img.naturalWidth, img.naturalHeight, side);
        octx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
        while (cache.size >= maxCacheEntries) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey === undefined) break;
          const evicted = cache.get(oldestKey);
          if (evicted) {
            evicted.width = 0;
            evicted.height = 0;
          }
          cache.delete(oldestKey);
        }
        cache.set(key, off);
      };

      const asyncQueue: DrawTask[] = [];
      for (const task of drawList) {
        if (!task.urls) {
          if (dict) drawFallback(task.cx, task.cy, task.drawSize, task.sp.displayName.slice(0, 2));
          continue;
        }
        const sprite = cache.get(task.sp.key);
        if (sprite) {
          cache.delete(task.sp.key);
          cache.set(task.sp.key, sprite);
          drawImageBox(sprite, sprite.width, sprite.height, task.cx, task.cy, task.drawSize);
          if (task.drawSize * dpr > sprite.width * 1.15) {
            asyncQueue.push(task);
          }
        } else {
          asyncQueue.push(task);
        }
      }

      for (const task of asyncQueue) {
        if (!task.urls) continue;
        const { cdnUrl, rawUrl } = task.urls;
        void loadCorsStickerImage(cdnUrl, rawUrl).then(img => {
          if (!alive) {
            if (img) img.src = "";
            return;
          }
          if (img) {
            drawImageBox(img, img.naturalWidth, img.naturalHeight, task.cx, task.cy, task.drawSize);
            cacheSprite(task.sp.key, img);
            img.src = "";
          } else {
            drawFallback(task.cx, task.cy, task.drawSize, task.sp.displayName.slice(0, 2));
          }
        });
      }

      return () => {
        alive = false;
      };
    }

    // Standard DOM mode for <= 150 visible species (full CSS hover & long-press rosette animations).
    canvasModeRef.current = false;
    hitTargetsRef.current = [];
    map.getContainer().style.cursor = "";
    if (cv) {
      cv.width = 0;
      cv.height = 0;
      cv.style.display = "none";
    }

    const makeStickerImg = (sp: SummarySpecies, sizePx: number) => {
      const urls = dict ? stickerUrlsForCode(dict, sp.code) : null;
      if (urls) {
        const img = document.createElement("img");
        img.src = urls.cdnUrl;
        img.alt = sp.displayName;
        img.title = sp.displayName;
        img.width = sizePx;
        img.height = sizePx;
        img.style.width = `${sizePx}px`;
        img.style.height = `${sizePx}px`;
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        img.onerror = () => {
          if (img.src !== urls.rawUrl) img.src = urls.rawUrl;
          else img.style.display = "none";
        };
        return img;
      }
      const fallback = document.createElement("span");
      fallback.className = "lifelist-map-pin-fallback";
      fallback.style.width = `${Math.round(sizePx * 0.74)}px`;
      fallback.style.height = `${Math.round(sizePx * 0.74)}px`;
      fallback.textContent = sp.displayName.slice(0, 2);
      return fallback;
    };

    for (const cluster of inViewClusters) {
      const total = cluster.items.length;
      const node = document.createElement("button");
      node.type = "button";
      node.className = total > 1 ? "lifelist-map-pin lifelist-map-ring" : "lifelist-map-pin";
      node.setAttribute(
        "aria-label",
        total > 1
          ? `${cluster.lead.loc || cluster.lead.displayName} · ${isKo ? `${total}종` : `${total} species`}`
          : cluster.lead.displayName,
      );

      let boxSize = stickerSize;
      let suppressNextClick = false;

      if (total === 1) {
        const sz = birdSizePx(cluster.lead);
        boxSize = sz;
        node.style.width = `${sz}px`;
        node.style.height = `${sz}px`;
        node.appendChild(makeStickerImg(cluster.lead, sz));
      } else {
        const { itemsPos, boxSize: rosetteBox } = layoutRosette(cluster);
        boxSize = rosetteBox;
        node.style.width = `${boxSize}px`;
        node.style.height = `${boxSize}px`;
        node.style.setProperty("--rest-scale", restScaleRatio.toFixed(3));

        itemsPos.forEach((p, idx) => {
          const slot = document.createElement("span");
          slot.className = "lifelist-map-rosette-item";
          slot.style.width = `${p.sizePx}px`;
          slot.style.height = `${p.sizePx}px`;
          slot.style.zIndex = String(idx + 1);
          slot.style.setProperty("--rx", `${p.rx.toFixed(1)}px`);
          slot.style.setProperty("--ry", `${p.ry.toFixed(1)}px`);
          slot.style.setProperty("--hx", `${p.hx.toFixed(1)}px`);
          slot.style.setProperty("--hy", `${p.hy.toFixed(1)}px`);
          slot.appendChild(makeStickerImg(p.sp, p.sizePx));
          node.appendChild(slot);
        });

        let holdTimer: number | undefined;
        let startPt: { x: number; y: number } | null = null;
        let isHolding = false;

        const clearHold = () => {
          if (holdTimer !== undefined) {
            window.clearTimeout(holdTimer);
            holdTimer = undefined;
          }
          startPt = null;
          if (isHolding) {
            isHolding = false;
            delete node.dataset.expanded;
            map?.dragging.enable();
          }
        };

        node.addEventListener("contextmenu", e => e.preventDefault());
        node.addEventListener("pointerdown", e => {
          if (e.pointerType === "mouse") return;
          startPt = { x: e.clientX, y: e.clientY };
          suppressNextClick = false;
          holdTimer = window.setTimeout(() => {
            isHolding = true;
            suppressNextClick = true;
            node.dataset.expanded = "true";
            map?.dragging.disable();
          }, 260);
        });
        node.addEventListener("pointermove", e => {
          if (!startPt || isHolding) return;
          if (Math.hypot(e.clientX - startPt.x, e.clientY - startPt.y) > 10) {
            clearHold();
          }
        });
        node.addEventListener("pointerup", () => clearHold());
        node.addEventListener("pointercancel", () => clearHold());
      }

      const marker = Leaflet.marker([cluster.lat, cluster.lon], {
        zIndexOffset: total > 1 ? Math.min(300, total) : 0,
        icon: Leaflet.divIcon({
          className: "lifelist-map-icon",
          html: node,
          iconSize: [boxSize, boxSize],
          iconAnchor: [boxSize / 2, boxSize / 2],
        }),
      });
      marker.on("click", e => {
        Leaflet.DomEvent.stopPropagation(e);
        if (suppressNextClick) {
          suppressNextClick = false;
          return;
        }
        setSelectedCluster(cluster);
      });
      marker.addTo(layer);
    }
  }, [clusters, dict, sizes, refSizeCm, stickerSize, sizeWeight, restGap, restScale, hoverGap, mobileApp, mapViewTick]);

  function resetGroupSettings() {
    setRestGap(DEFAULT_REST_GAP);
    setRestScale(DEFAULT_REST_SCALE);
    setHoverGap(DEFAULT_HOVER_GAP);
  }

  function cancelMapVideo() {
    if (videoAbortRef.current) {
      videoAbortRef.current.cancelled = true;
      videoAbortRef.current.stop?.();
      videoAbortRef.current = null;
    }
    setVideoState(null);
  }

  async function downloadMapVideo(durationSec = videoDurationSec) {
    if (videoState) return;
    const map = mapRef.current;
    const outCanvas = videoCanvasRef.current;
    if (!map || !outCanvas || !canExportVideo(outCanvas)) {
      alert(
        L(
          "현재 브라우저에서는 영상 저장을 지원하지 않습니다. 최신 Chrome 또는 Safari에서 이용해 주세요.",
          "Video export is not supported in this browser. Please try the latest Chrome or Safari.",
        ),
      );
      return;
    }
    if (!located.length) return;

    const abort: VideoAbortHandle = { cancelled: false };
    videoAbortRef.current = abort;

    setSelectedCluster(null);
    setGroupMenuOpen(false);

    // On mobile, close the bottom-half settings dock first so the map records full-screen!
    const isNarrowMobile = typeof window !== "undefined" && window.innerWidth <= 640;
    if (isNarrowMobile && settingsOpen) {
      onCloseSettings?.();
      await new Promise(r => window.setTimeout(r, 200));
      if (abort.cancelled) return;
      map.invalidateSize({ animate: false });
      await new Promise(r => window.setTimeout(r, 80));
      if (abort.cancelled) return;
    }

    const cssSize = map.getSize();
    if (cssSize.x <= 0 || cssSize.y <= 0) {
      videoAbortRef.current = null;
      return;
    }

    const birdSizePx = (sp: SummarySpecies) => {
      const cm = speciesSizeCm(sizes, sp.code, refSizeCm);
      const factor = relativeSizeFactor(cm, refSizeCm, sizeWeight);
      return Math.max(14, Math.min(360, Math.round(stickerSize * factor)));
    };

    const margin = Math.min(90, stickerSize);
    const inFrame: { item: SummarySpecies; px: number; py: number; sizePx: number }[] = [];
    for (const { item, point } of located) {
      const pt = map.latLngToContainerPoint([point.lat, point.lon]);
      if (
        pt.x >= -margin &&
        pt.x <= cssSize.x + margin &&
        pt.y >= -margin &&
        pt.y <= cssSize.y + margin
      ) {
        inFrame.push({ item, px: pt.x, py: pt.y, sizePx: birdSizePx(item) });
      }
    }

    if (!inFrame.length) {
      videoAbortRef.current = null;
      alert(
        L(
          "현재 지도 화면 안에 표시할 관찰 기록이 없습니다. 화면 맞춤 후 다시 시도해 주세요.",
          "No observations are currently visible on screen. Try Fit View and export again.",
        ),
      );
      return;
    }

    // Chronological order: earliest lifer first → latest lifer last; undated at end
    inFrame.sort((a, b) => {
      const ad = a.item.date || "9999-99-99";
      const bd = b.item.date || "9999-99-99";
      if (ad !== bd) return ad.localeCompare(bd);
      return a.item.order - b.item.order;
    });

    const total = inFrame.length;
    setVideoState({ phase: "prep", loaded: 0, total });

    // Fit within 720p macroblock area (921,600 px, 16px aligned) on mobile so EVERY Android/iOS
    // H.264 hardware & software encoder (including Level 3.1) runs smoothly with zero stalls.
    const isTouchMobile =
      mobileApp || (typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
    const maxPixels = isTouchMobile ? 921_600 : 1_600_000;
    const { outW, outH } = fitVideoDims(cssSize.x, cssSize.y, maxPixels);
    const sx = outW / cssSize.x;
    const sy = outH / cssSize.y;

    type AnimBird = {
      item: SummarySpecies;
      px: number;
      py: number;
      sizePx: number;
      atlasIdx: number;
      atlasX: number;
      atlasY: number;
      hasSprite: boolean;
      startMs: number;
      settled: boolean;
      extraRotSign: number;
    };

    // Pack ALL bird sprites into 1-2 compact texture atlas canvases instead of 780+ separate <canvas>
    // elements (creating 500+ GPU canvases on Android Chrome exhausts GPU surfaces and freezes encoding!).
    const cellPx = isTouchMobile ? (total > 350 ? 80 : 104) : total > 500 ? 96 : 128;
    const atlasCols = Math.min(32, Math.max(1, Math.floor(2560 / cellPx)));
    const cellsPerAtlas = atlasCols * atlasCols;
    const atlasCount = Math.ceil(total / cellsPerAtlas);
    const atlases: HTMLCanvasElement[] = [];
    const atlasCtxs: CanvasRenderingContext2D[] = [];

    let baseMapCanvas: HTMLCanvasElement | null = null;
    let settledCanvas: HTMLCanvasElement | null = null;

    try {
      for (let a = 0; a < atlasCount; a++) {
        const remaining = total - a * cellsPerAtlas;
        const used = Math.min(cellsPerAtlas, remaining);
        const cols = Math.min(atlasCols, used);
        const rows = Math.ceil(used / cols);
        const ac = document.createElement("canvas");
        ac.width = cols * cellPx;
        ac.height = rows * cellPx;
        const actx = ac.getContext("2d");
        if (!actx) throw new Error("Sprite atlas context unavailable");
        atlases.push(ac);
        atlasCtxs.push(actx);
      }

      // 1. Render exact current basemap tiles onto baseMapCanvas (handles fractional zoom & Pacific wrap!)
      baseMapCanvas = document.createElement("canvas");
      baseMapCanvas.width = outW;
      baseMapCanvas.height = outH;
      const baseMapCtx = baseMapCanvas.getContext("2d");
      if (!baseMapCtx) throw new Error("Base map canvas context unavailable");

      settledCanvas = document.createElement("canvas");
      settledCanvas.width = outW;
      settledCanvas.height = outH;
      const settledCtx = settledCanvas.getContext("2d");
      if (!settledCtx) throw new Error("Canvas context unavailable");

      baseMapCtx.fillStyle = "#e6edf1";
      baseMapCtx.fillRect(0, 0, outW, outH);

      const zoom = map.getZoom();
      const cfg = MAP_STYLES[mapStyle];
      const maxNative = cfg.maxNativeZoom ?? cfg.maxZoom;
      const tileZ = Math.max(0, Math.min(maxNative, Math.round(zoom)));
      const tileScale = Math.pow(2, zoom - tileZ);
      const tileCssSize = 256 * tileScale;
      const nTiles = 1 << tileZ;
      const pxBounds = map.getPixelBounds();
      const originX = pxBounds.min?.x ?? 0;
      const originY = pxBounds.min?.y ?? 0;

      const txMin = Math.floor(originX / tileCssSize);
      const txMax = Math.floor((originX + cssSize.x - 1) / tileCssSize);
      const tyMin = Math.max(0, Math.floor(originY / tileCssSize));
      const tyMax = Math.min(nTiles - 1, Math.floor((originY + cssSize.y - 1) / tileCssSize));

      const tileJobs: Promise<void>[] = [];
      for (let ty = tyMin; ty <= tyMax; ty++) {
        for (let tx = txMin; tx <= txMax; tx++) {
          const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
          const url = buildTileUrl(cfg, tileZ, wrappedX, ty);
          const fallbackUrl = buildTileUrl(MAP_STYLES.blank, Math.min(tileZ, MAP_STYLES.blank.maxZoom), wrappedX, ty);
          const dx = (tx * tileCssSize - originX) * sx;
          const dy = (ty * tileCssSize - originY) * sy;
          const dw = tileCssSize * sx + 0.6;
          const dh = tileCssSize * sy + 0.6;
          tileJobs.push(
            loadCorsMapTile(url)
              .then(img => img ?? (mapStyle !== "blank" ? loadCorsMapTile(fallbackUrl) : null))
              .then(img => {
                if (!img || abort.cancelled) return;
                baseMapCtx.save();
                if (mapStyle === "soft") {
                  baseMapCtx.filter = "saturate(0.42) brightness(1.06) contrast(0.92)";
                }
                baseMapCtx.imageSmoothingEnabled = true;
                baseMapCtx.imageSmoothingQuality = "high";
                baseMapCtx.drawImage(img, dx, dy, dw, dh);
                baseMapCtx.restore();
                img.src = "";
              }),
          );
        }
      }

      // 2. Simultaneously pack all chronological bird stickers into the 1-2 atlas canvases
      const { totalMs: TOTAL_MS, introMs: INTRO_MS, revealMs: REVEAL_MS, popMs: POP_MS } =
        computeVideoTimings(durationSec);

      let loadedCount = 0;
      let lastProgAt = 0;
      const birds: AnimBird[] = new Array(total);
      const mapSpriteCache = spriteCacheRef.current;

      const spriteJobs = inFrame.map((entry, idx) => {
        const atlasIdx = Math.floor(idx / cellsPerAtlas);
        const localIdx = idx % cellsPerAtlas;
        const usedInAtlas = Math.min(cellsPerAtlas, total - atlasIdx * cellsPerAtlas);
        const colsInAtlas = Math.min(atlasCols, usedInAtlas);
        const ax = (localIdx % colsInAtlas) * cellPx;
        const ay = Math.floor(localIdx / colsInAtlas) * cellPx;
        const actx = atlasCtxs[atlasIdx];

        const finishBird = (hasSprite: boolean) => {
          const frac = total > 1 ? idx / (total - 1) : 0;
          birds[idx] = {
            item: entry.item,
            px: entry.px,
            py: entry.py,
            sizePx: entry.sizePx,
            atlasIdx,
            atlasX: ax,
            atlasY: ay,
            hasSprite,
            startMs: INTRO_MS + frac * REVEAL_MS,
            settled: false,
            extraRotSign: idx % 2 === 0 ? -1 : 1,
          };
          loadedCount++;
          const now = performance.now();
          if (loadedCount === total || now - lastProgAt > 80) {
            lastProgAt = now;
            setVideoState({ phase: "prep", loaded: loadedCount, total });
          }
        };

        // Copy directly from already-cached map sprite into our atlas (zero network!)
        const cached = mapSpriteCache.get(entry.item.key);
        if (cached && cached.width > 0 && cached.height > 0) {
          actx.imageSmoothingEnabled = true;
          actx.imageSmoothingQuality = "high";
          actx.drawImage(cached, ax, ay, cellPx, cellPx);
          finishBird(true);
          return Promise.resolve();
        }

        const urls = dict ? stickerUrlsForCode(dict, entry.item.code) : null;
        const p = urls ? loadCorsStickerImage(urls.cdnUrl, urls.rawUrl) : Promise.resolve(null);
        return p.then(img => {
          if (abort.cancelled) {
            if (img) img.src = "";
            return;
          }
          let ok = false;
          if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
            const fit = containRect(img.naturalWidth, img.naturalHeight, cellPx);
            actx.imageSmoothingEnabled = true;
            actx.imageSmoothingQuality = "high";
            actx.drawImage(img, ax + fit.x, ay + fit.y, fit.w, fit.h);
            img.src = "";
            ok = true;
          } else if (img) {
            img.src = "";
          }
          finishBird(ok);
        });
      });

      await Promise.all([...tileJobs, ...spriteJobs]);
      if (abort.cancelled) return;

      const resetPlaybackState = () => {
        settledCtx.setTransform(1, 0, 0, 1, 0, 0);
        settledCtx.drawImage(baseMapCanvas!, 0, 0);
        for (let i = 0; i < birds.length; i++) {
          birds[i].settled = false;
        }
      };
      resetPlaybackState();

      // 3. Setup live output canvas
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) throw new Error("Output canvas context unavailable");

      // Single-texture atlas blit (zero GPU surface churn, zero shadowBlur lag even at 1,000+ birds!)
      const drawBirdOn = (
        ctx: CanvasRenderingContext2D,
        b: AnimBird,
        scaleFactor: number,
        alpha: number,
        rotDeg: number,
      ) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(b.px, b.py);
        if (rotDeg) ctx.rotate((rotDeg * Math.PI) / 180);
        if (scaleFactor !== 1) ctx.scale(scaleFactor, scaleFactor);
        if (b.hasSprite) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(
            atlases[b.atlasIdx],
            b.atlasX,
            b.atlasY,
            cellPx,
            cellPx,
            -b.sizePx / 2,
            -b.sizePx / 2,
            b.sizePx,
            b.sizePx,
          );
        } else {
          ctx.fillStyle = "#087e72";
          ctx.beginPath();
          ctx.arc(0, 0, Math.max(7, b.sizePx * 0.24), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      };

      const drawHud = (revealedCount: number, latest: AnimBird | null) => {
        outCtx.setTransform(sx, 0, 0, sy, 0, 0);
        const padX = 12;
        const padY = 12;
        const dateText = formatHudDate(latest?.item.date) || (year ? (isKo ? `${year}년` : year) : "LiferAtlas");
        const countText = isKo ? `${revealedCount}종` : `${revealedCount} sp.`;
        const subText = latest ? latest.item.displayName : L("관찰 기록 타임랩스", "Life List Time-lapse");

        outCtx.save();
        outCtx.font = "800 15px Arial, 'Noto Sans CJK KR', sans-serif";
        const dateW = outCtx.measureText(dateText).width;
        outCtx.font = "800 15px Arial, 'Noto Sans CJK KR', sans-serif";
        const countW = outCtx.measureText(countText).width;
        outCtx.font = "600 11.5px Arial, 'Noto Sans CJK KR', sans-serif";
        const subW = Math.min(180, outCtx.measureText(subText).width);

        const boxW = Math.max(dateW + countW + 38, subW + 24, 138);
        const boxH = 48;

        outCtx.shadowColor = "rgba(15, 34, 48, 0.16)";
        outCtx.shadowBlur = 12;
        outCtx.shadowOffsetY = 3;
        drawRoundedRectPath(outCtx, padX, padY, boxW, boxH, 11);
        outCtx.fillStyle = "rgba(255, 255, 255, 0.90)";
        outCtx.fill();
        outCtx.shadowColor = "transparent";
        outCtx.strokeStyle = "rgba(204, 218, 224, 0.95)";
        outCtx.lineWidth = 1;
        outCtx.stroke();

        // Date (top-left)
        outCtx.textBaseline = "middle";
        outCtx.textAlign = "left";
        outCtx.font = "800 14.5px Arial, 'Noto Sans CJK KR', sans-serif";
        outCtx.fillStyle = "#163042";
        outCtx.fillText(dateText, padX + 12, padY + 17);

        // Cumulative count (top-right teal)
        outCtx.textAlign = "right";
        outCtx.font = "800 14.5px Arial, 'Noto Sans CJK KR', sans-serif";
        outCtx.fillStyle = "#087e72";
        outCtx.fillText(countText, padX + boxW - 12, padY + 17);

        // Latest species name (bottom-left)
        outCtx.textAlign = "left";
        outCtx.font = "600 11.5px Arial, 'Noto Sans CJK KR', sans-serif";
        outCtx.fillStyle = "#526a79";
        const clippedSub = subText.length > 22 ? subText.slice(0, 21) + "…" : subText;
        outCtx.fillText(clippedSub, padX + 12, padY + 35, boxW - 24);

        // Subtle watermark bottom-right
        outCtx.textAlign = "right";
        outCtx.textBaseline = "bottom";
        outCtx.font = "700 10px Arial, 'Noto Sans CJK KR', sans-serif";
        outCtx.fillStyle = "rgba(22, 48, 66, 0.62)";
        outCtx.fillText("LiferAtlas", cssSize.x - 10, cssSize.y - 8);
        outCtx.restore();
      };

      const drawFrame = (elapsed: number) => {
        let revealedCount = 0;
        let latest: AnimBird | null = null;

        // Permanently stamp finished birds onto settledCanvas (later birds naturally cover earlier ones!)
        settledCtx.setTransform(sx, 0, 0, sy, 0, 0);
        for (let i = 0; i < birds.length; i++) {
          const b = birds[i];
          if (elapsed < b.startMs) break;
          revealedCount++;
          latest = b;
          if (!b.settled && elapsed >= b.startMs + POP_MS) {
            drawBirdOn(settledCtx, b, 1, 1, 0);
            b.settled = true;
          }
        }

        // Blit basemap + all settled birds in one draw call
        outCtx.setTransform(1, 0, 0, 1, 0, 0);
        outCtx.drawImage(settledCanvas!, 0, 0);

        // Draw currently popping-in birds on top
        outCtx.setTransform(sx, 0, 0, sy, 0, 0);
        for (let i = 0; i < birds.length; i++) {
          const b = birds[i];
          if (elapsed < b.startMs) break;
          if (b.settled) continue;
          const u = Math.max(0, Math.min(1, (elapsed - b.startMs) / POP_MS));
          const alpha = Math.min(1, u * 2.5);
          const popScale = popScaleCurve(u);
          const extraRot = (1 - easeOutCubic(u)) * 10 * b.extraRotSign;
          drawBirdOn(outCtx, b, popScale, alpha, extraRot);
        }

        drawHud(revealedCount, latest);
      };

      setVideoState({ phase: "record", progress: 0 });
      const encoded = await encodeCanvasVideo({
        canvas: outCanvas,
        width: outW,
        height: outH,
        totalMs: TOTAL_MS,
        fps: 30,
        bitrate: isTouchMobile ? 4_500_000 : 6_000_000,
        drawFrame,
        onProgress: progress => setVideoState({ phase: "record", progress }),
        abort,
        onResetForRetry: resetPlaybackState,
      });

      if (abort.cancelled || !encoded || !encoded.blob.size) return;

      const { blob, ext } = encoded;
      const regionTag = [country || L("전세계", "World"), year ? (isKo ? `${year}년` : year) : ""].filter(Boolean).join("-");
      const safeTag = regionTag.replace(/[\\/:*?"<>|]/g, "-");
      const filename = `LiferAtlas-${isKo ? "지도" : "map"}_${safeTag}.${ext}`;
      const blobUrl = URL.createObjectURL(blob);

      if (isTouchMobile) {
        const file = new File([blob], filename, { type: blob.type || `video/${ext}` });
        const shared = await shareFileIfPossible(file, filename);
        if (shared) {
          URL.revokeObjectURL(blobUrl);
        } else {
          setSavedVideo(prev => {
            if (prev) {
              try {
                URL.revokeObjectURL(prev.url);
              } catch {}
            }
            return { url: blobUrl, file, filename };
          });
        }
      } else {
        triggerBlobDownload(blobUrl, filename);
      }
    } catch {
      if (!abort.cancelled) {
        alert(L("지도 영상 저장 중 오류가 발생했습니다.", "An error occurred while saving the map video."));
      }
    } finally {
      for (const ac of atlases) {
        ac.width = 0;
        ac.height = 0;
      }
      if (baseMapCanvas) {
        baseMapCanvas.width = 0;
        baseMapCanvas.height = 0;
      }
      if (settledCanvas) {
        settledCanvas.width = 0;
        settledCanvas.height = 0;
      }
      if (outCanvas) {
        outCanvas.width = 0;
        outCanvas.height = 0;
      }
      if (videoAbortRef.current === abort) {
        videoAbortRef.current = null;
      }
      setVideoState(null);
    }
  }

  const currentStyleLabel = isKo ? MAP_STYLES[mapStyle].labelKo : MAP_STYLES[mapStyle].labelEn;

  const groupControlsContent = (
    <div className="map-group-settings">
      <div className="settings-group-block">
        <h4>{L("접힌 상태 (마우스 안 올렸을 때)", "Collapsed (Default)")}</h4>
        <label className="settings-slider-row settings-slider-compact">
          <span>{isKo ? `크기 (${restScale}%)` : `Size (${restScale}%)`}</span>
          <input
            type="range"
            aria-label={L("접힘 크기", "Collapsed sticker size")}
            min={30}
            max={120}
            step={5}
            value={restScale}
            onChange={e => setRestScale(Number(e.target.value))}
          />
        </label>
        <label className="settings-slider-row settings-slider-compact">
          <span>{L("간격", "Spacing")}</span>
          <input
            type="range"
            aria-label={L("접힘 간격", "Collapsed spacing")}
            min={0.55}
            max={1.8}
            step={0.05}
            value={restGap}
            onChange={e => setRestGap(Number(e.target.value))}
          />
        </label>
      </div>

      <div className="settings-group-block">
        <h4>{L("펼친 상태 (올렸을 때 · 길게 누를 때)", "Expanded (Hover / Long-press)")}</h4>
        <label className="settings-slider-row settings-slider-compact">
          <span>{L("간격", "Spacing")}</span>
          <input
            type="range"
            aria-label={L("펼침 간격", "Expanded spacing")}
            min={0.5}
            max={0.75}
            step={0.01}
            value={hoverGap}
            onChange={e => setHoverGap(Number(e.target.value))}
          />
        </label>
      </div>

      <div className="settings-group-foot">
        <button type="button" className="reset-mini-btn" onClick={resetGroupSettings}>
          <RotateCcw size={13} />
          {L("기본값", "Reset")}
        </button>
      </div>
    </div>
  );

  return (
    <div ref={panelRef} className="lifelist-map-panel" data-fullscreen={fullscreen || undefined}>
      {/* Desktop collapsible settings bar (shown on > 640px when Settings is toggled open) */}
      {settingsOpen && (
        <div className="lifelist-map-controls map-controls-desktop">
          <button
            type="button"
            className="map-style-btn"
            aria-label={L("지도 스타일 선택", "Select map style")}
            aria-expanded={styleModalOpen}
            onClick={() => {
              setGroupMenuOpen(false);
              setStyleModalOpen(true);
            }}
          >
            <MapIcon size={14} />
            <span>{currentStyleLabel}</span>
          </button>

          {familyOptions.length > 0 && (
            <button
              type="button"
              className={isFamilyFiltered ? "map-family-btn is-filtered" : "map-family-btn"}
              aria-expanded={familyModalOpen}
              aria-pressed={isFamilyFiltered}
              onClick={() => {
                setGroupMenuOpen(false);
                setFamilyModalOpen(true);
              }}
            >
              <Filter size={14} />
              <span>
                {L("과 필터", "Families")}
                {isFamilyFiltered ? ` (${checkedFamilyCount}/${familyOptions.length})` : ""}
              </span>
            </button>
          )}

          <label className="lifelist-size-control">
            <span>{L("크기", "Size")}</span>
            <input
              type="range"
              aria-label={L("스티커 크기", "Sticker size")}
              min={24}
              max={120}
              step={4}
              value={stickerSize}
              onChange={e => setStickerSize(Number(e.target.value))}
            />
          </label>

          <label className="lifelist-size-control">
            <span>{L("실제 크기", "Real Scale")}</span>
            <input
              type="range"
              aria-label={L("지도 실제 크기 반영", "Real-world size ratio")}
              min={0}
              max={100}
              step={5}
              value={sizeWeight}
              onChange={e => setSizeWeight(Number(e.target.value))}
            />
          </label>

          <button
            type="button"
            aria-expanded={groupMenuOpen}
            aria-pressed={groupMenuOpen}
            onClick={() => setGroupMenuOpen(v => !v)}
          >
            <Layers size={14} />
            {L("그룹 설정", "Group")}
          </button>

          <button type="button" onClick={fitView} disabled={!located.length || Boolean(videoState)}>
            <LocateFixed size={14} />
            {L("화면 맞춤", "Fit View")}
          </button>

          {videoState ? (
            <button type="button" className="danger-ghost" onClick={cancelMapVideo}>
              <Square size={13} />
              {L("녹화 취소", "Cancel")}
            </button>
          ) : (
            <button
              type="button"
              className="poster-video-btn"
              disabled={!located.length}
              onClick={() => {
                setGroupMenuOpen(false);
                setVideoModalOpen(true);
              }}
            >
              <Film size={14} />
              {L("영상 저장", "Save Video")}
            </button>
          )}

          <button type="button" aria-pressed={fullscreen} disabled={Boolean(videoState)} onClick={() => onFullscreenChange(!fullscreen)}>
            {fullscreen ? (
              <>
                <Minimize2 size={14} />
                {L("전체 화면 닫기", "Exit Fullscreen")}
              </>
            ) : (
              <>
                <Maximize2 size={14} />
                {L("전체 화면", "Fullscreen")}
              </>
            )}
          </button>
        </div>
      )}

      {failed && (
        <p role="status" className="map-notice">
          {L("지도 타일을 불러오지 못했습니다. 네트워크를 확인하세요.", "Failed to load map tiles. Please check your connection.")}
        </p>
      )}

      <div className="lifelist-map-stage" data-map-style={mapStyle}>
        <div ref={host} className="lifelist-map-canvas" />

        <canvas
          ref={videoCanvasRef}
          className="map-video-canvas"
          data-active={videoState?.phase === "record" ? "true" : undefined}
          aria-hidden="true"
        />

        {videoState && (
          <div className="map-rec-overlay" role="status" aria-live="polite">
            <div className="poster-rec-pill map-rec-pill">
              {videoState.phase === "prep" ? (
                <>
                  {L("준비 중", "Preparing")} {videoState.loaded} / {videoState.total}
                </>
              ) : (
                <>
                  <span className="poster-rec-dot" aria-hidden="true" />
                  {L("녹화 중", "Recording")} {videoState.progress}%
                </>
              )}
            </div>
            <button type="button" className="map-rec-cancel-btn" onClick={cancelMapVideo}>
              <Square size={11} />
              {L("취소", "Cancel")}
            </button>
          </div>
        )}

        {/* Fullscreen minimal floating icon controls (Mobile always, Desktop when settings bar is closed) */}
        {fullscreen && (
          <div className="map-fs-floating-actions" data-desktop-visible={!settingsOpen || undefined}>
            <button
              type="button"
              className="tab-icon-btn"
              aria-label={L("지도 설정", "Map settings")}
              title={L("지도 설정", "Map settings")}
              aria-expanded={settingsOpen}
              aria-pressed={settingsOpen}
              onClick={onToggleSettings}
            >
              <SlidersHorizontal size={16} />
            </button>
            <button
              type="button"
              className="tab-icon-btn primary"
              aria-label={L("전체 화면 닫기", "Exit fullscreen")}
              title={L("전체 화면 닫기", "Exit fullscreen")}
              onClick={() => onFullscreenChange(false)}
            >
              <Minimize2 size={16} />
            </button>
          </div>
        )}

        {/* Desktop group settings floating popover */}
        {groupMenuOpen && (
          <div className="map-settings-popover" role="dialog" aria-label={L("그룹 설정", "Group Settings")}>
            <header>
              <strong>{L("그룹 설정", "Group Settings")}</strong>
              <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={() => setGroupMenuOpen(false)}>
                <X size={16} />
              </button>
            </header>
            {groupControlsContent}
          </div>
        )}

        {selectedCluster && (
          <aside className="lifelist-map-sheet" aria-label={L("선택 위치 관찰 종", "Species at this location")}>
            <header>
              <div className="min-w-0">
                <strong>{selectedCluster.lead.loc || selectedCluster.lead.countryLabel || L("관찰 위치", "Location")}</strong>
                <small>
                  {isKo ? `${selectedCluster.items.length}종` : `${selectedCluster.items.length} species`}
                  {selectedCluster.lead.countryLabel ? ` · ${selectedCluster.lead.countryLabel}` : ""}
                  {!selectedCluster.exact ? ` · ${L("지역 기준", "Region centroid")}` : ""}
                </small>
              </div>
              <button
                type="button"
                className="plain"
                aria-label={L("닫기", "Close")}
                onClick={() => setSelectedCluster(null)}
              >
                <X size={16} />
              </button>
            </header>
            <ul>
              {selectedCluster.items.map(sp => {
                const urls = dict ? stickerUrlsForCode(dict, sp.code) : null;
                return (
                  <li key={sp.key}>
                    <span className="lifelist-sheet-thumb">
                      {urls ? (
                        <img src={urls.cdnUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        <Bird size={16} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="lifelist-sheet-name">
                        {sp.url ? (
                          <a href={sp.url} target={mobileApp ? undefined : "_blank"} rel="noopener noreferrer">
                            {sp.displayName}
                          </a>
                        ) : (
                          <span>{sp.displayName}</span>
                        )}
                      </div>
                      {(sp.subEnglish || sp.scientific) && (
                        <div className="lifelist-sheet-sub" lang={sp.subEnglish ? "en" : "la"}>
                          {sp.subEnglish ? sp.subEnglish : <i>{sp.scientific}</i>}
                        </div>
                      )}
                      <div className="lifelist-sheet-meta">
                        {sp.date && <time>{sp.date}</time>}
                        {sp.loc && <span>{sp.loc}</span>}
                        {sp.subId && (
                          <a
                            href={`https://ebird.org/checklist/${sp.subId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={L("eBird 체크리스트", "eBird checklist")}
                          >
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>

      {/* Mobile bottom-half live settings dock (shows map unobstructed in top half!) */}
      {settingsOpen && (
        <div className="mobile-bottom-sheet" role="region" aria-label={L("지도 설정", "Map Settings")}>
          <header>
            <strong>{L("지도 설정", "Map Settings")}</strong>
            <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={onCloseSettings}>
              <X size={16} />
            </button>
          </header>
          <div className="mobile-bottom-sheet-body">
            <div className="settings-select-grid">
              <div className={familyOptions.length > 0 ? "settings-field" : "settings-field settings-field-full"}>
                <span>{L("지도 스타일", "Map Style")}</span>
                <button
                  type="button"
                  className="settings-family-trigger"
                  aria-label={L("지도 설정 스타일", "Map style")}
                  aria-expanded={styleModalOpen}
                  onClick={() => setStyleModalOpen(true)}
                >
                  <MapIcon size={13} />
                  <span>{currentStyleLabel}</span>
                </button>
              </div>

              {familyOptions.length > 0 && (
                <div className="settings-field">
                  <span>{L("과 필터", "Families")}</span>
                  <button
                    type="button"
                    className={isFamilyFiltered ? "settings-family-trigger is-filtered" : "settings-family-trigger"}
                    aria-expanded={familyModalOpen}
                    aria-pressed={isFamilyFiltered}
                    onClick={() => setFamilyModalOpen(true)}
                  >
                    <Filter size={13} />
                    <span>
                      {isFamilyFiltered
                        ? isKo
                          ? `${checkedFamilyCount}/${familyOptions.length}과`
                          : `${checkedFamilyCount}/${familyOptions.length}`
                        : isKo
                          ? `전체 (${familyOptions.length}과)`
                          : `All (${familyOptions.length})`}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <div className="settings-group-block">
              <h4>{L("스티커", "Stickers")}</h4>
              <label className="settings-slider-row settings-slider-compact">
                <span>{L("크기", "Size")}</span>
                <input
                  type="range"
                  aria-label={L("지도 설정 스티커 크기", "Map sticker size")}
                  min={24}
                  max={120}
                  step={4}
                  value={stickerSize}
                  onChange={e => setStickerSize(Number(e.target.value))}
                />
              </label>
              <label className="settings-slider-row settings-slider-compact">
                <span>{L("실제 크기", "Real Scale")}</span>
                <input
                  type="range"
                  aria-label={L("지도 설정 실제 크기 반영", "Map real-world size ratio")}
                  min={0}
                  max={100}
                  step={5}
                  value={sizeWeight}
                  onChange={e => setSizeWeight(Number(e.target.value))}
                />
              </label>
            </div>

            {groupControlsContent}

            <div className="settings-action-row">
              <button
                type="button"
                className="settings-fit-btn"
                disabled={!located.length || Boolean(videoState)}
                onClick={fitView}
              >
                <LocateFixed size={15} />
                {L("화면 맞춤", "Fit View")}
              </button>
              <button
                type="button"
                className="settings-fit-btn settings-video-btn"
                disabled={!located.length || Boolean(videoState)}
                onClick={() => setVideoModalOpen(true)}
              >
                <Film size={15} />
                {L("영상 저장", "Save Video")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Map Video Duration Picker Modal */}
      <VideoDurationDialog
        open={videoModalOpen}
        title={L("지도 영상 저장", "Save Map Video")}
        speciesCount={located.length}
        durationSec={videoDurationSec}
        onDurationChange={setVideoDurationSec}
        onClose={() => setVideoModalOpen(false)}
        onStart={sec => {
          void downloadMapVideo(sec);
        }}
      />

      {/* Mobile / iOS Map Video Save & Share Modal */}
      <dialog
        ref={videoSaveDialogRef}
        className="poster-save-dialog"
        aria-label={L("지도 영상 저장", "Save Map Video")}
        onClose={closeVideoSaveDialog}
        onClick={e => {
          if (e.target === e.currentTarget) closeVideoSaveDialog();
        }}
      >
        {savedVideo && (
          <>
            <header className="row poster-save-head">
              <h2>{L("지도 영상 저장", "Save Map Video")}</h2>
              <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={closeVideoSaveDialog}>
                <X size={18} />
              </button>
            </header>
            <div className="poster-save-preview">
              <video src={savedVideo.url} controls autoPlay loop muted playsInline />
            </div>
            <p className="poster-save-tip">
              {isKo ? (
                <>
                  아래 <b>공유 / 사진에 저장</b> 또는 <b>파일 다운로드</b>로 영상을 저장할 수 있습니다.
                </>
              ) : (
                <>
                  Tap <b>Share / Save</b> or <b>Download File</b> below to save your video.
                </>
              )}
            </p>
            <div className="poster-save-actions">
              {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    const ok = await shareFileIfPossible(savedVideo.file, savedVideo.filename);
                    if (ok) closeVideoSaveDialog();
                  }}
                >
                  <Share2 size={15} />
                  {L("공유 / 사진에 저장", "Share / Save")}
                </button>
              )}
              <a className="poster-save-download-btn" href={savedVideo.url} download={savedVideo.filename}>
                <Download size={15} />
                {L("파일 다운로드", "Download File")}
              </a>
            </div>
          </>
        )}
      </dialog>

      {/* Map Style Picker Modal Dialog */}
      <dialog
        ref={styleDialogRef}
        className="map-style-dialog"
        aria-label={L("지도 스타일", "Map Style")}
        onClose={() => setStyleModalOpen(false)}
        onClick={e => {
          if (e.target === e.currentTarget) setStyleModalOpen(false);
        }}
      >
        {styleModalOpen && (
          <>
            <header className="map-family-dialog-head">
              <div className="min-w-0">
                <h2>{L("지도 스타일", "Map Style")}</h2>
                <small>{isKo ? `현재: ${currentStyleLabel}` : `Current: ${currentStyleLabel}`}</small>
              </div>
              <button
                type="button"
                className="plain"
                aria-label={L("닫기", "Close")}
                onClick={() => setStyleModalOpen(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="map-style-scroll">
              <div className="map-style-grid" role="radiogroup" aria-label={L("지도 스타일 목록", "Map styles")}>
                {(Object.entries(MAP_STYLES) as [MapStyleId, (typeof MAP_STYLES)[MapStyleId]][]).map(
                  ([id, cfg]) => {
                    const selected = mapStyle === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={selected ? "map-style-card is-selected" : "map-style-card"}
                        onClick={() => {
                          setMapStyle(id);
                          setStyleModalOpen(false);
                        }}
                      >
                        <span className="map-style-thumb" data-map-style={id}>
                          <img
                            src={previewTileUrl(cfg)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="map-style-check" aria-hidden="true">
                            {selected && <Check size={11} strokeWidth={3} />}
                          </span>
                        </span>
                        <span className="map-style-meta">
                          <strong>{isKo ? cfg.labelKo : cfg.labelEn}</strong>
                          <small>{isKo ? cfg.descKo : cfg.descEn}</small>
                        </span>
                      </button>
                    );
                  },
                )}
              </div>
            </div>
          </>
        )}
      </dialog>

      {/* Family Filter Modal Dialog */}
      <dialog
        ref={familyDialogRef}
        className="map-family-dialog"
        aria-label={L("과 필터", "Filter Families")}
        onClose={() => {
          setFamilyModalOpen(false);
          setFamilyQuery("");
        }}
        onClick={e => {
          if (e.target === e.currentTarget) setFamilyModalOpen(false);
        }}
      >
        {familyModalOpen && (
          <>
            <header className="map-family-dialog-head">
              <div className="min-w-0">
                <h2>{L("과 필터", "Filter Families")}</h2>
                <small>
                  {isKo
                    ? `${checkedFamilyCount}/${familyOptions.length}과 선택 · ${located.length}종 표시`
                    : `${checkedFamilyCount}/${familyOptions.length} families · ${located.length} species`}
                </small>
              </div>
              <button
                type="button"
                className="plain"
                aria-label={L("닫기", "Close")}
                onClick={() => setFamilyModalOpen(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="map-family-dialog-tools">
              <input
                type="search"
                aria-label={L("과 이름 검색", "Search families")}
                placeholder={L("과 이름 검색", "Search families")}
                value={familyQuery}
                onChange={e => setFamilyQuery(e.target.value)}
              />
              <div className="map-family-bulk-btns">
                <button
                  type="button"
                  disabled={checkedFamilyCount === familyOptions.length}
                  onClick={selectAllFamilies}
                >
                  {L("전체 선택", "Select All")}
                </button>
                <button
                  type="button"
                  disabled={checkedFamilyCount === 0}
                  onClick={clearAllFamilies}
                >
                  {L("전체 해제", "Clear All")}
                </button>
              </div>
            </div>

            <div className="map-family-scroll">
              <div className="map-family-grid" role="group" aria-label={L("과 목록", "Families")}>
                {visibleFamilyOptions.length === 0 ? (
                  <p className="map-family-empty">{L("일치하는 과가 없습니다.", "No matching families.")}</p>
                ) : (
                  visibleFamilyOptions.map(fam => {
                    const checked = selectedFamilySet === null || selectedFamilySet.has(fam.key);
                    const primaryLabel = fam.korean || fam.english || fam.scientific || L("기타 · 미분류", "Other / Unclassified");
                    const titleParts = [
                      fam.korean,
                      fam.english,
                      fam.scientific ? `(${fam.scientific})` : "",
                    ].filter(Boolean);
                    return (
                      <button
                        key={fam.key}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        title={titleParts.join(" · ")}
                        className={checked ? "family-filter-card is-checked" : "family-filter-card"}
                        onClick={() => toggleFamily(fam.key)}
                      >
                        <span className="family-filter-check" aria-hidden="true">
                          {checked && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span className="family-filter-icon">
                          <FamilyStickerIcon urls={fam.iconUrls} label={primaryLabel} />
                        </span>
                        <span className="family-filter-name" lang={fam.korean && isKo ? undefined : "en"}>
                          {primaryLabel}
                        </span>
                        {fam.scientific && primaryLabel !== fam.scientific && (
                          <span className="family-filter-sci" lang="la">
                            {fam.scientific}
                          </span>
                        )}
                        <span className="family-filter-count">{isKo ? `${fam.count}종` : fam.count}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <footer className="map-family-dialog-foot">
              <button
                type="button"
                className="primary"
                onClick={() => setFamilyModalOpen(false)}
              >
                {isKo ? `확인 (${located.length}종)` : `Apply (${located.length})`}
              </button>
            </footer>
          </>
        )}
      </dialog>
    </div>
  );
}
