export type MapStyleId = "blank" | "lightLabels" | "ocean" | "worldTopo" | "natgeo" | "satellite" | "darkSatellite";

export const MAP_STYLE_KEY = "lifer-atlas-map-style-v1";
export const ROUTES_MAP_STYLE_KEY = "lifer-atlas-routes-map-style-v1";
const ESRI_ATTR = "Tiles &copy; Esri";
const GBIF_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> &copy; <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> · <a href="https://www.gbif.org/" target="_blank" rel="noreferrer">GBIF</a>';

const PREVIEW_TILE = { z: 6, x: 54, y: 25 };

export function previewTileUrl(cfg: { url: string; subdomains?: string }) {
  return cfg.url
    .replace("{s}", cfg.subdomains?.[0] ?? "a")
    .replace("{z}", String(PREVIEW_TILE.z))
    .replace("{x}", String(PREVIEW_TILE.x))
    .replace("{y}", String(PREVIEW_TILE.y));
}

export const MAP_STYLES: Record<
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
    isDark?: boolean;
  }
> = {
  blank: {
    labelKo: "라이트 캔버스",
    labelEn: "Light Canvas",
    descKo: "지명 없이 새 스티커가 돋보이는 깔끔한 배경",
    descEn: "Clean labelless canvas that highlights bird stickers",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 18,
    maxNativeZoom: 16,
  },
  lightLabels: {
    labelKo: "라이트 (지명)",
    labelEn: "Light (Labels)",
    descKo: "경계선 없이 깔끔한 한국어 지명 라이트 지도",
    descEn: "Borderless light basemap with clean place names",
    url: "https://tile.gbif.org/3857/omt/{z}/{x}/{y}@2x.png?style=gbif-geyser",
    attribution: GBIF_ATTR,
    maxZoom: 16,
    maxNativeZoom: 14,
  },
  ocean: {
    labelKo: "해양 지형도",
    labelEn: "Ocean Atlas",
    descKo: "파스텔 바다 수심 음영과 부드러운 자연 지형",
    descEn: "Pastel ocean bathymetry with soft physical terrain",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 16,
    maxNativeZoom: 10,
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
  satellite: {
    labelKo: "위성 지도",
    labelEn: "Satellite",
    descKo: "고배율 확대에 강한 고선명 항공·위성 사진",
    descEn: "High-clarity satellite imagery for deep zoom",
    url: "https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics",
    maxZoom: 18,
  },
  darkSatellite: {
    labelKo: "어두운 위성",
    labelEn: "Dark Satellite",
    descKo: "경로 색상이 선명하게 돋보이는 야간 톤 위성 지도",
    descEn: "Dimmed night-tone satellite imagery that makes routes glow",
    url: "https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics",
    maxZoom: 18,
    isDark: true,
  },
};

export function loadMapStyle(): MapStyleId {
  if (typeof window === "undefined") return "blank";
  try {
    const saved = localStorage.getItem(MAP_STYLE_KEY);
    if (saved && saved in MAP_STYLES) return saved as MapStyleId;
  } catch {}
  return "blank";
}

export function loadRoutesMapStyle(): MapStyleId {
  if (typeof window === "undefined") return "darkSatellite";
  try {
    const saved = localStorage.getItem(ROUTES_MAP_STYLE_KEY);
    if (saved && saved in MAP_STYLES) return saved as MapStyleId;
  } catch {}
  return "darkSatellite";
}

// Shift western-hemisphere longitudes (< -30°W, mid-Atlantic) by +360° so the
// map stays contiguous around the Pacific Ocean (~150°E center).
const PACIFIC_SPLIT_LON = -30;

export function toPacificLon(lon: number): number {
  let wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  if (wrapped < PACIFIC_SPLIT_LON) wrapped += 360;
  return wrapped;
}
