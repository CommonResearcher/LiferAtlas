import type Leaflet from "leaflet";
import type { Lang } from "./i18n";
import {
  buildTileUrl,
  disposeCorsTile,
  loadCorsTile,
  MAP_STYLES,
  toPacificLon,
  type CorsTileImage,
  type MapStyleId,
} from "./map-styles";
import { computeCumulativeHudStats, type RouteDetailMode, type RoutePoint, type RouteStory } from "./route-engine";
import type { StoredRoutePhoto } from "./route-photos";
import {
  buildPlaybackPlan,
  sampleRoutePhoto,
  easeEventProgress,
  easeInOutCubic,
  latToMercY,
  lonToMercX,
  sampleCamera,
  sliceCoordsProgress,
  type CameraState,
  type RouteSafeFrame,
} from "./route-playback";
import {
  buildGlobeFrameDataFromPlan,
  GlobeRenderer,
  GlobeTileStore,
  sampleGlobeCameraFromPlan,
} from "./route-globe";
import {
  encodeCanvasVideo,
  type VideoAbortHandle,
} from "./video-export";

const DEFAULT_CANVAS_FONT =
  "'Source Sans 3', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', sans-serif";

export type RouteFontPresetId = "source" | "pretendard" | "jakarta" | "space" | "editorial" | "dm";

export const ROUTE_FONT_PRESETS: Record<
  RouteFontPresetId,
  { labelKo: string; labelEn: string; bodyFont: string; displayFont: string }
> = {
  source: {
    labelKo: "기본",
    labelEn: "Classic",
    bodyFont: DEFAULT_CANVAS_FONT,
    displayFont: DEFAULT_CANVAS_FONT,
  },
  pretendard: {
    labelKo: "Pretendard",
    labelEn: "Pretendard",
    bodyFont: "'Pretendard Variable', 'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
    displayFont: "'Pretendard Variable', 'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
  },
  jakarta: {
    labelKo: "Jakarta",
    labelEn: "Jakarta",
    bodyFont: "'Plus Jakarta Sans', 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif",
    displayFont: "'Plus Jakarta Sans', 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif",
  },
  space: {
    labelKo: "Space",
    labelEn: "Space",
    bodyFont: "'Space Grotesk', 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif",
    displayFont: "'Space Grotesk', 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif",
  },
  editorial: {
    labelKo: "Serif",
    labelEn: "Editorial",
    bodyFont: "'Pretendard Variable', 'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
    displayFont: "'Newsreader', 'Noto Serif KR', 'Pretendard Variable', Georgia, serif",
  },
  dm: {
    labelKo: "DM Sans",
    labelEn: "DM Sans",
    bodyFont: "'DM Sans', 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif",
    displayFont: "'DM Sans', 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif",
  },
};

export type RouteAspectId = "9:16" | "4:5" | "1:1" | "16:9";

export interface RouteAspectSpec {
  id: RouteAspectId;
  label: string;
  cssRatio: string;
  ratioNum: number;
  logW: number;
  logH: number;
  desktopW: number;
  desktopH: number;
  mobileW: number;
  mobileH: number;
  deadTop: number;
  deadSide: number;
  deadBottom: number;
}

export const ROUTE_ASPECT_PRESETS: Record<RouteAspectId, RouteAspectSpec> = {
  "9:16": {
    id: "9:16",
    label: "9:16",
    cssRatio: "9 / 16",
    ratioNum: 9 / 16,
    logW: 360,
    logH: 640,
    desktopW: 1008,
    desktopH: 1792,
    mobileW: 720,
    mobileH: 1280,
    deadTop: 73.33,
    deadSide: 13.33,
    deadBottom: 150,
  },
  "4:5": {
    id: "4:5",
    label: "4:5",
    cssRatio: "4 / 5",
    ratioNum: 4 / 5,
    logW: 400,
    logH: 500,
    desktopW: 896,
    desktopH: 1120,
    mobileW: 704,
    mobileH: 880,
    deadTop: 14,
    deadSide: 10,
    deadBottom: 24,
  },
  "1:1": {
    id: "1:1",
    label: "1:1",
    cssRatio: "1 / 1",
    ratioNum: 1,
    logW: 450,
    logH: 450,
    desktopW: 1024,
    desktopH: 1024,
    mobileW: 768,
    mobileH: 768,
    deadTop: 14,
    deadSide: 10,
    deadBottom: 24,
  },
  "16:9": {
    id: "16:9",
    label: "16:9",
    cssRatio: "16 / 9",
    ratioNum: 16 / 9,
    logW: 640,
    logH: 360,
    desktopW: 1792,
    desktopH: 1008,
    mobileW: 1280,
    mobileH: 720,
    deadTop: 12,
    deadSide: 14,
    deadBottom: 22,
  },
};

export const ROUTE_DOT_BASE = 0.7;
export const ROUTE_LINE_BASE = 0.7;
export const ROUTE_FONT_BASE = 1.1;
export const ROUTE_PHOTO_SCALE_MIN = 0.4;
export const ROUTE_PHOTO_SCALE_MAX = 4.0;
export const ROUTE_HUD_WIDTH_MIN = 0.5;
export const ROUTE_HUD_WIDTH_MAX = 1.0;

const LOG_W = 360;
const LOG_H = 640;

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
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

function visibleTilesForCamera(
  cam: CameraState,
  tierZ: number,
  logicalW = LOG_W,
  logicalH = LOG_H,
): { z: number; x: number; y: number }[] {
  const nTiles = Math.pow(2, tierZ);
  const worldPx = 256 * Math.pow(2, cam.zoom);
  const centerX = lonToMercX(cam.pacLon) * worldPx;
  const centerY = latToMercY(cam.lat) * worldPx;
  const halfW = logicalW / 2;
  const halfH = logicalH / 2;
  const tileCss = 256 * Math.pow(2, cam.zoom - tierZ);

  const txMin = Math.floor((centerX - halfW) / tileCss);
  const txMax = Math.floor((centerX + halfW) / tileCss);
  const tyMin = Math.max(0, Math.floor((centerY - halfH) / tileCss));
  const tyMax = Math.min(nTiles - 1, Math.floor((centerY + halfH) / tileCss));

  const out: { z: number; x: number; y: number }[] = [];
  for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      out.push({ z: tierZ, x: tx, y: ty });
    }
  }
  return out;
}

const PREWARMED_TILE_URLS = new Set<string>();

/**
 * Warms the browser's CORS HTTP cache with exact Leaflet tile URLs for every steady scene
 * in a playback plan so live 2D playback renders crisply without waiting on tiles mid-motion.
 */
export async function prewarmLeafletTilesForPlan(
  mapStyle: MapStyleId,
  plan: ReturnType<typeof buildPlaybackPlan>,
  abort: VideoAbortHandle,
  onProgress: (pct: number) => void,
  isTouchMobile = false,
  logicalW = LOG_W,
  logicalH = LOG_H,
  previewScale = 1,
): Promise<void> {
  const cfg = MAP_STYLES[mapStyle];
  const maxNative = cfg.maxNativeZoom ?? cfg.maxZoom;
  const urls = new Set<string>();
  const scale = previewScale > 0 && Number.isFinite(previewScale) ? previewScale : 1;
  const zoomOffset = Math.log2(scale);
  const viewW = Math.round(logicalW * scale * 1.12);
  const viewH = Math.round(logicalH * scale * 1.12);

  const addCamAtZoom = (cam: CameraState, z: number) => {
    const cz = Math.max(1, Math.min(maxNative, z));
    const n = Math.pow(2, cz);
    const scaledCam: CameraState = { lat: cam.lat, pacLon: cam.pacLon, zoom: cam.zoom + zoomOffset };
    for (const t of visibleTilesForCamera(scaledCam, cz, viewW, viewH)) {
      const wx = ((t.x % n) + n) % n;
      const url = buildTileUrl(cfg, cz, wx, t.y);
      if (!PREWARMED_TILE_URLS.has(url)) urls.add(url);
    }
  };

  // Deduplicate steady scene cameras + overview
  const seenCam = new Set<string>();
  const steady: CameraState[] = [];
  for (let i = 0; i < plan.samples.length; i++) {
    const cam = plan.samples[i];
    const prev = i > 0 ? plan.samples[i - 1] : cam;
    const next = i < plan.samples.length - 1 ? plan.samples[i + 1] : cam;
    const isSteady =
      Math.abs(cam.zoom - prev.zoom) < 0.02 &&
      Math.abs(cam.zoom - next.zoom) < 0.02 &&
      Math.abs(cam.lat - prev.lat) < 0.02 &&
      Math.abs(cam.pacLon - prev.pacLon) < 0.02;
    if (!isSteady) continue;
    const ck = `${cam.lat.toFixed(2)}|${cam.pacLon.toFixed(2)}|${cam.zoom.toFixed(2)}`;
    if (!seenCam.has(ck)) {
      seenCam.add(ck);
      steady.push(cam);
    }
  }
  steady.push(plan.overview);

  // Warm Leaflet's exact tile zoom (round(cam.zoom + zoomOffset)) for every steady scene
  for (const cam of steady) {
    addCamAtZoom(cam, Math.round(cam.zoom + zoomOffset));
  }
  // Base z=2 so wide overview transitions never show blank tiles
  for (let ty = 0; ty < 4; ty++) {
    for (let tx = 0; tx < 4; tx++) {
      const url = buildTileUrl(cfg, Math.min(2, maxNative), tx, ty);
      if (!PREWARMED_TILE_URLS.has(url)) urls.add(url);
    }
  }

  const list = [...urls];
  if (list.length === 0) {
    onProgress(100);
    return;
  }
  const total = list.length;
  let done = 0;
  const tasks = list.map(url => async () => {
    if (abort.cancelled) return;
    try {
      const resp = await fetch(url, { mode: "cors", credentials: "omit", cache: "force-cache" }).catch(() =>
        fetch(url, { mode: "cors", credentials: "omit" }),
      );
      if (resp.ok) {
        await resp.arrayBuffer();
        PREWARMED_TILE_URLS.add(url);
      }
    } catch {
      // Ignore individual prewarm failures
    }
    done++;
    onProgress(Math.round((done / total) * 100));
  });
  await runWithConcurrency(tasks, isTouchMobile ? 6 : 12);
}

async function runWithConcurrency<T>(tasks: (() => Promise<T>)[], limit: number): Promise<void> {
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (nextIdx < tasks.length) {
      const i = nextIdx++;
      await tasks[i]();
    }
  });
  await Promise.all(workers);
}

export type HudPosition = { x: number; y: number };

// Dragging uses the same logical pixels as the exported frame, regardless of CSS size.
export function routeHudBounds(
  aspect: RouteAspectSpec,
  inset: number,
  scale: number,
  position?: HudPosition,
  widthScale = 1,
) {
  const fontScale = Math.max(0.6, Math.min(2.5, scale * ROUTE_FONT_BASE));
  const baseLeft = Math.round(aspect.deadSide + inset);
  const top = Math.round(aspect.deadTop + inset);
  const baseWidth = Math.max(180, aspect.logW - baseLeft * 2);
  const wScale = Math.max(ROUTE_HUD_WIDTH_MIN, Math.min(ROUTE_HUD_WIDTH_MAX, widthScale));
  const minW = Math.min(baseWidth, 140);
  const width = Math.max(minW, Math.round(baseWidth * wScale));
  const defaultX = Math.round((aspect.logW - width) / 2);
  const height = Math.round(16 + 39 * fontScale);
  const custom = position;
  return {
    x: custom ? Math.round(Math.max(1, Math.min(aspect.logW - width - 1, custom.x))) : defaultX,
    y: custom ? Math.round(Math.max(16, Math.min(aspect.logH - height - 1, custom.y))) : top,
    width, height, fontScale, baseWidth,
  };
}

export interface PhotoCaptionLayout {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  padX: number;
  padY: number;
  height: number;
}

export function wrapPhotoCaption(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
  maxLines = 2,
): string[] {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean || maxLines <= 0) return [];
  const limit = Math.max(1, maxWidth);
  if (measureWidth(clean) <= limit) return [clean];

  const ellipsis = "…";
  const truncate = (value: string) => {
    const trimmed = value.trimEnd();
    if (measureWidth(trimmed) <= limit) return trimmed;
    const chars = Array.from(trimmed);
    while (chars.length > 0 && measureWidth(chars.join("").trimEnd() + ellipsis) > limit) {
      chars.pop();
    }
    const out = chars.join("").trimEnd();
    return out ? out + ellipsis : ellipsis;
  };

  const lines: string[] = [];
  let rest = clean;
  while (rest && lines.length < maxLines - 1) {
    if (measureWidth(rest) <= limit) {
      lines.push(rest);
      rest = "";
      break;
    }
    const chars = Array.from(rest);
    let fit = 0;
    let lastSpace = -1;
    let acc = "";
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const next = acc + ch;
      if (measureWidth(next) > limit) break;
      acc = next;
      fit = i + 1;
      if (ch === " ") lastSpace = i;
    }
    let breakAt = fit;
    if (chars[fit] === " ") {
      breakAt = fit;
    } else if (lastSpace > 0) {
      breakAt = lastSpace;
    }
    if (breakAt <= 0) breakAt = 1;
    lines.push(chars.slice(0, breakAt).join("").trimEnd());
    rest = chars.slice(breakAt).join("").trimStart();
  }
  if (rest) {
    lines.push(truncate(rest));
  }
  return lines;
}

export function layoutRoutePhotoCaption(
  caption: string | undefined,
  photoWidth: number,
  scale = 1,
  fontPreset: RouteFontPresetId = "source",
  ctx?: CanvasRenderingContext2D | null,
  maxLines = 2,
): PhotoCaptionLayout | null {
  const clean = caption?.trim();
  if (!clean) return null;
  const hudFontScale = Math.max(0.6, Math.min(2.5, scale * ROUTE_FONT_BASE));
  const baseFontSize = Math.max(7.5, Math.min(13, 8.5 * hudFontScale));
  const widthCap = photoWidth < 95 ? Math.max(6.5, photoWidth * 0.1) : baseFontSize;
  const fontSize = Math.round(Math.min(baseFontSize, widthCap) * 10) / 10;
  const lineHeight = Math.round(fontSize * 1.25);
  const padX = photoWidth < 90 ? 4 : 5;
  const padY = 3;
  const maxTextW = Math.max(14, photoWidth - padX * 2);
  const fontFamily = (ROUTE_FONT_PRESETS[fontPreset] ?? ROUTE_FONT_PRESETS.source).bodyFont;
  const font = `400 ${fontSize}px ${fontFamily}`;

  let measureWidth: (s: string) => number;
  if (ctx) {
    ctx.save();
    ctx.font = font;
    measureWidth = (s: string) => ctx.measureText(s).width;
  } else {
    measureWidth = (s: string) => {
      let w = 0;
      for (const ch of s) {
        w += /[\u1100-\uFFFF]/.test(ch) ? fontSize * 0.95 : ch === " " ? fontSize * 0.3 : fontSize * 0.56;
      }
      return w;
    };
  }

  let lines: string[];
  try {
    lines = wrapPhotoCaption(clean, maxTextW, measureWidth, maxLines);
  } finally {
    if (ctx) ctx.restore();
  }
  if (!lines.length) return null;

  return {
    lines,
    fontSize,
    lineHeight,
    padX,
    padY,
    height: padY * 2 + lines.length * lineHeight,
  };
}

export type PhotoDimensionLike = {
  naturalWidth?: number;
  naturalHeight?: number;
  width?: number;
  height?: number;
};

export interface PhotoCardPlacement<T extends PhotoDimensionLike = PhotoDimensionLike> {
  x: number;
  y: number;
  width: number;
  height: number;
  photoHeight: number;
  caption: PhotoCaptionLayout | null;
  img?: T;
  panel?: "left" | "right";
}

export interface PhotoCaptionBand {
  x: number;
  bottomY: number;
  width: number;
  maxHeight: number;
  caption: PhotoCaptionLayout;
  cardIndices: number[];
}

export interface PhotoGroupLayout<T extends PhotoDimensionLike = PhotoDimensionLike> {
  x: number;
  y: number;
  width: number;
  height: number;
  cards: PhotoCardPlacement<T>[];
  captionBands: PhotoCaptionBand[];
}

function arrangePhotoItemsForCaptionMerging<T extends { caption?: string }>(items: T[]): T[] {
  const count = items.length;
  if (count <= 2) return items;

  const groups: { key: string; indices: number[] }[] = [];
  const byKey = new Map<string, { key: string; indices: number[] }>();
  const emptyIndices: number[] = [];
  for (let i = 0; i < count; i++) {
    const key = items[i].caption?.trim() ?? "";
    if (!key) {
      emptyIndices.push(i);
      continue;
    }
    let g = byKey.get(key);
    if (!g) {
      g = { key, indices: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.indices.push(i);
  }

  if (count === 3) {
    const pair = groups.find(g => g.indices.length === 2);
    if (!pair) return items;
    const otherIdx = [0, 1, 2].find(i => !pair.indices.includes(i))!;
    // Unique photo on top (index 0), matching pair side-by-side on bottom row (indices 1, 2)
    return [items[otherIdx], items[pair.indices[0]], items[pair.indices[1]]];
  }

  // count === 4
  const quad = groups.find(g => g.indices.length === 4);
  if (quad) return items;

  const triple = groups.find(g => g.indices.length === 3);
  if (triple) {
    const otherIdx = [0, 1, 2, 3].find(i => !triple.indices.includes(i))!;
    // Top row: [A, B], Bottom row: [A, A] so Top-Left A connects to Bottom [A, A]
    return [items[triple.indices[0]], items[otherIdx], items[triple.indices[1]], items[triple.indices[2]]];
  }

  const pairs = groups.filter(g => g.indices.length === 2);
  if (pairs.length === 2) {
    return [
      items[pairs[0].indices[0]],
      items[pairs[0].indices[1]],
      items[pairs[1].indices[0]],
      items[pairs[1].indices[1]],
    ];
  }

  if (pairs.length === 1) {
    const pair = pairs[0];
    const singles = [0, 1, 2, 3].filter(i => !pair.indices.includes(i));
    if (pair.indices[0] < singles[0]) {
      return [items[pair.indices[0]], items[pair.indices[1]], items[singles[0]], items[singles[1]]];
    }
    return [items[singles[0]], items[singles[1]], items[pair.indices[0]], items[pair.indices[1]]];
  }

  return items;
}

// Fixed 4:3 photo area box defined solely by aspect, inset, user position, and photoScale.
// All 1~3 photos and collages render strictly inside this box so the area never jumps between cues.
export function routePhotoAreaBounds(
  aspect: RouteAspectSpec,
  hudInset: number,
  position?: HudPosition,
  photoScale = 1,
) {
  const { logW, logH } = aspect;
  const scale = Math.max(ROUTE_PHOTO_SCALE_MIN, Math.min(ROUTE_PHOTO_SCALE_MAX, photoScale));
  const baseW = aspect.id === "16:9" ? Math.min(152, Math.round(logW * 0.24)) : Math.round(logW * 0.34);
  const baseH = Math.round((baseW * 3) / 4);
  const maxW = Math.max(40, logW - 12);
  const maxH = Math.max(36, logH - 48);
  const fitRatio = Math.min(scale, maxW / baseW, maxH / baseH);
  const width = Math.max(40, Math.round(baseW * fitRatio));
  const height = Math.max(30, Math.round(baseH * fitRatio));
  const defaultX =
    aspect.id === "16:9"
      ? Math.round(Math.max(1, Math.min(logW - width - 1, logW - aspect.deadSide - hudInset - width)))
      : Math.round(Math.max(1, Math.min(logW - width - 1, aspect.deadSide + hudInset)));
  const defaultY = Math.round(Math.max(16, Math.min(logH - height - 1, logH - aspect.deadBottom - hudInset - height)));
  const custom = position;
  return {
    x: custom ? Math.round(Math.max(1, Math.min(logW - width - 1, custom.x))) : defaultX,
    y: custom ? Math.round(Math.max(16, Math.min(logH - height - 1, custom.y))) : defaultY,
    width,
    height,
  };
}

function layoutWidescreenCollagePanel<T extends PhotoDimensionLike>(
  panel: "left" | "right",
  panelX: number,
  bottomY: number,
  panelW: number,
  tileH: number,
  parts: T[],
): PhotoCardPlacement<T>[] {
  const k = parts.length;
  if (k === 0) return [];
  if (k === 1) {
    return [
      {
        x: panelX,
        y: bottomY - tileH,
        width: panelW,
        height: tileH,
        photoHeight: tileH,
        caption: null,
        img: parts[0],
        panel,
      },
    ];
  }
  const panelH = tileH * 2;
  const panelY = bottomY - panelH;
  const rows = k <= 3 ? k : Math.ceil(k / 2);
  const cards: PhotoCardPlacement<T>[] = [];
  let idx = 0;
  for (let row = 0; row < rows; row++) {
    const cols = Math.floor((k - idx) / (rows - row));
    const y0 = panelY + Math.round((row * panelH) / rows);
    const y1 = panelY + Math.round(((row + 1) * panelH) / rows);
    const h = Math.max(1, y1 - y0);
    for (let col = 0; col < cols; col++) {
      const x0 = panelX + Math.round((col * panelW) / cols);
      const x1 = panelX + Math.round(((col + 1) * panelW) / cols);
      const w = Math.max(1, x1 - x0);
      cards.push({
        x: x0,
        y: y0,
        width: w,
        height: h,
        photoHeight: h,
        caption: null,
        img: parts[idx++],
        panel,
      });
    }
  }
  return cards;
}

export function routeWidescreenPhotoBoxes(
  aspect: RouteAspectSpec,
  hudInset: number,
  rightPosition?: HudPosition,
  leftPosition?: HudPosition,
  photoScale = 1,
) {
  const { logW, logH } = aspect;
  const inset = Math.max(0, Math.min(30, hudInset));
  const scale = Math.max(ROUTE_PHOTO_SCALE_MIN, Math.min(ROUTE_PHOTO_SCALE_MAX, photoScale));
  const leftEdge = Math.round(aspect.deadSide + inset);
  const rightEdge = Math.round(logW - aspect.deadSide - inset);
  const bottomEdge = Math.round(logH - aspect.deadBottom - inset);
  const topClear = Math.round(aspect.deadTop + inset + 68);

  const baseTileW = Math.min(148, Math.round(logW * 0.23));
  const baseTileH = Math.round((baseTileW * 3) / 4);
  const maxColH = Math.max(72, logH - 32);
  const maxColW = Math.max(48, Math.floor((logW - 24) / 2));
  const fitRatio = Math.min(scale, maxColW / baseTileW, maxColH / (baseTileH * 2));
  const tileW = Math.max(40, Math.round(baseTileW * fitRatio));
  const tileH = Math.max(30, Math.round(baseTileH * fitRatio));
  const colW = tileW;
  const colH = tileH * 2;

  const clampBox = (pos: HudPosition | undefined, defX: number, defY: number) => ({
    x: pos
      ? Math.round(Math.max(1, Math.min(logW - colW - 1, pos.x)))
      : Math.round(Math.max(1, Math.min(logW - colW - 1, defX))),
    y: pos
      ? Math.round(Math.max(16, Math.min(logH - colH - 1, pos.y)))
      : Math.round(Math.max(16, Math.min(logH - colH - 1, defY))),
    width: colW,
    height: colH,
  });

  const defaultY = Math.max(topClear, bottomEdge - colH);
  const right = clampBox(rightPosition, rightEdge - colW, defaultY);
  const left = clampBox(leftPosition, leftEdge, defaultY);

  return { right, left, tileW, tileH };
}

function layoutWidescreenPhotos<T extends PhotoDimensionLike>(
  aspect: RouteAspectSpec,
  hudInset: number,
  items: { img?: T; caption?: string }[],
  position?: HudPosition,
  opts?: {
    photoScale?: number;
    fontScale?: number;
    fontPreset?: RouteFontPresetId;
    ctx?: CanvasRenderingContext2D | null;
    collageParts?: T[];
    leftPosition?: HudPosition;
  },
): PhotoGroupLayout<T> {
  const inset = Math.max(0, Math.min(30, hudInset));
  const { right, left, tileW, tileH } = routeWidescreenPhotoBoxes(
    aspect,
    inset,
    position,
    opts?.leftPosition,
    opts?.photoScale ?? 1,
  );
  const buildCaption = (text: string | undefined, width: number, maxLines = 2) =>
    text
      ? layoutRoutePhotoCaption(text, width, opts?.fontScale ?? 1, opts?.fontPreset ?? "source", opts?.ctx, maxLines)
      : null;

  const collageParts = opts?.collageParts;
  const isSplitCollage = Boolean(collageParts && collageParts.length >= 2);
  const rawList = items.length > 0 ? items.slice(0, 4) : [{ img: undefined, caption: undefined }];
  const count = rawList.length;

  // Single non-collage photo: bottom slot of the right column (오른쪽 아래)
  if (!isSplitCollage && count === 1) {
    const entry = rawList[0];
    const natW = Math.max(1, entry.img?.naturalWidth || entry.img?.width || 4);
    const natH = Math.max(1, entry.img?.naturalHeight || entry.img?.height || 3);
    const ratio = Math.min(tileW / natW, tileH / natH);
    const drawW = Math.max(1, Math.round(natW * ratio));
    const drawH = Math.max(1, Math.round(natH * ratio));
    const slotY = right.y + tileH;
    const x = right.x + (tileW - drawW);
    const y = slotY + (tileH - drawH);
    const caption = buildCaption(entry.caption, drawW);
    const cards: PhotoCardPlacement<T>[] = [
      { x, y, width: drawW, height: drawH, photoHeight: drawH, caption, img: entry.img, panel: "right" },
    ];
    const captionBands: PhotoCaptionBand[] = caption
      ? [{ x, bottomY: y + drawH, width: drawW, maxHeight: Math.round(drawH * 0.44), caption, cardIndices: [0] }]
      : [];
    return { x: right.x, y: right.y, width: right.width, height: right.height, cards, captionBands };
  }

  if (isSplitCollage && collageParts) {
    const rightCount = Math.ceil(collageParts.length / 2);
    const rightParts = collageParts.slice(0, rightCount);
    const leftParts = collageParts.slice(rightCount);
    const rightCards = layoutWidescreenCollagePanel("right", right.x, right.y + right.height, tileW, tileH, rightParts);
    const leftCards = layoutWidescreenCollagePanel("left", left.x, left.y + left.height, tileW, tileH, leftParts);
    const cards = [...rightCards, ...leftCards];
    const sharedText = rawList[0]?.caption?.trim();
    const captionBands: PhotoCaptionBand[] = [];
    if (sharedText && rightCards.length > 0) {
      const cap = buildCaption(sharedText, tileW, 2);
      if (cap) {
        captionBands.push({
          x: right.x,
          bottomY: right.y + right.height,
          width: tileW,
          maxHeight: Math.round(tileH * 0.5),
          caption: cap,
          cardIndices: rightCards.map((_, i) => i),
        });
      }
    }
    return { x: right.x, y: right.y, width: right.width, height: right.height, cards, captionBands };
  }

  // Individual 2, 3, or 4 photos placed directly inside the right & left 2-photo columns:
  const arranged = arrangePhotoItemsForWidescreenColumns(rawList);
  const cText = (i: number) => arranged[i]?.caption?.trim() ?? "";
  const rects: { x: number; y: number; w: number; h: number; panel: "left" | "right" }[] =
    count === 2
      ? [
          { x: right.x, y: right.y, w: tileW, h: tileH, panel: "right" },
          { x: right.x, y: right.y + tileH, w: tileW, h: tileH, panel: "right" },
        ]
      : count === 3
        ? [
            { x: right.x, y: right.y, w: tileW, h: tileH, panel: "right" },
            { x: right.x, y: right.y + tileH, w: tileW, h: tileH, panel: "right" },
            { x: left.x, y: left.y + tileH, w: tileW, h: tileH, panel: "left" },
          ]
        : [
            { x: right.x, y: right.y, w: tileW, h: tileH, panel: "right" },
            { x: right.x, y: right.y + tileH, w: tileW, h: tileH, panel: "right" },
            { x: left.x, y: left.y, w: tileW, h: tileH, panel: "left" },
            { x: left.x, y: left.y + tileH, w: tileW, h: tileH, panel: "left" },
          ];

  const cards: PhotoCardPlacement<T>[] = arranged.map((entry, i) => {
    const r = rects[i];
    return {
      x: r.x,
      y: r.y,
      width: r.w,
      height: r.h,
      photoHeight: r.h,
      caption: buildCaption(entry.caption, r.w),
      img: entry.img,
      panel: r.panel,
    };
  });

  const captionBands: PhotoCaptionBand[] = [];
  const pushCardBand = (idx: number) => {
    const text = cText(idx);
    if (!text) return;
    const card = cards[idx];
    const cap = buildCaption(text, card.width);
    if (!cap) return;
    captionBands.push({
      x: card.x,
      bottomY: card.y + card.height,
      width: card.width,
      maxHeight: Math.round(card.height * 0.44),
      caption: cap,
      cardIndices: [idx],
    });
  };

  if (cText(0) && cText(0) === cText(1)) {
    pushCardBand(1);
  } else {
    pushCardBand(0);
    pushCardBand(1);
  }

  if (count === 3) {
    pushCardBand(2);
  } else if (count === 4) {
    if (cText(2) && cText(2) === cText(3)) {
      pushCardBand(3);
    } else {
      pushCardBand(2);
      pushCardBand(3);
    }
  }

  return { x: right.x, y: right.y, width: right.width, height: right.height, cards, captionBands };
}

function arrangePhotoItemsForWidescreenColumns<T extends { caption?: string }>(items: T[]): T[] {
  const count = items.length;
  if (count <= 2) return items;
  const groups: { key: string; indices: number[] }[] = [];
  const byKey = new Map<string, { key: string; indices: number[] }>();
  for (let i = 0; i < count; i++) {
    const key = items[i].caption?.trim() ?? "";
    if (!key) continue;
    let g = byKey.get(key);
    if (!g) {
      g = { key, indices: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.indices.push(i);
  }
  if (count === 3) {
    const pair = groups.find(g => g.indices.length === 2);
    if (!pair) return items;
    const otherIdx = [0, 1, 2].find(i => !pair.indices.includes(i))!;
    // Put matching pair on Right column [0, 1] and unique photo on Left-Bottom [2]
    return [items[pair.indices[0]], items[pair.indices[1]], items[otherIdx]];
  }
  // count === 4: group pairs into columns [0, 1] (right) and [2, 3] (left)
  return arrangePhotoItemsForCaptionMerging(items);
}

// Arranges 1~4 photos strictly inside the fixed 4:3 photo area box (captions overlaid inside each photo):
// - 1: aspect-fit top-aligned inside the box (4:3 photo fills the 4:3 box)
// - 2: gapless 2-column row top-aligned inside the box
// - 3: triangle layout (1 centered on top row, 2 gapless on bottom row), each exact 4:3
// - 4: gapless 2x2 grid filling the exact 4:3 box (each tile 4:3, captions inside)
export function routePhotoGroupLayout<T extends PhotoDimensionLike>(
  aspect: RouteAspectSpec,
  hudInset: number,
  items: { img?: T; caption?: string }[],
  position?: HudPosition,
  opts?: {
    photoScale?: number;
    fontScale?: number;
    fontPreset?: RouteFontPresetId;
    ctx?: CanvasRenderingContext2D | null;
    collageParts?: T[];
    leftPosition?: HudPosition;
  },
): PhotoGroupLayout<T> {
  if (aspect.id === "16:9") {
    return layoutWidescreenPhotos(aspect, hudInset, items, position, opts);
  }
  const box = routePhotoAreaBounds(aspect, hudInset, position, opts?.photoScale ?? 1);
  const rawList = items.length > 0 ? items.slice(0, 4) : [{ img: undefined, caption: undefined }];
  const list = arrangePhotoItemsForCaptionMerging(rawList);
  const count = list.length;
  const buildCaption = (text: string | undefined, width: number, maxLines = 2) =>
    text
      ? layoutRoutePhotoCaption(text, width, opts?.fontScale ?? 1, opts?.fontPreset ?? "source", opts?.ctx, maxLines)
      : null;

  const captionBands: PhotoCaptionBand[] = [];
  const pushBand = (cardIndices: number[], cards: PhotoCardPlacement<T>[], text: string | undefined) => {
    const clean = text?.trim();
    if (!clean || !cardIndices.length) return;
    const first = cards[cardIndices[0]];
    const last = cards[cardIndices[cardIndices.length - 1]];
    const width = last.x + last.width - first.x;
    const merged = cardIndices.length > 1;
    const caption = buildCaption(clean, width, merged ? 1 : 2);
    if (!caption) return;
    captionBands.push({
      x: first.x,
      bottomY: first.y + first.height,
      width,
      maxHeight: Math.round(first.height * 0.44),
      caption,
      cardIndices,
    });
  };

  if (count === 1) {
    const entry = list[0];
    const natW = Math.max(1, entry.img?.naturalWidth || entry.img?.width || 4);
    const natH = Math.max(1, entry.img?.naturalHeight || entry.img?.height || 3);
    const ratio = Math.min(box.width / natW, box.height / natH);
    const drawW = Math.max(1, Math.round(natW * ratio));
    const drawH = Math.max(1, Math.round(natH * ratio));
    const caption = buildCaption(entry.caption, drawW);
    const cards: PhotoCardPlacement<T>[] = [
      {
        x: box.x,
        y: box.y,
        width: drawW,
        height: drawH,
        photoHeight: drawH,
        caption,
        img: entry.img,
      },
    ];
    pushBand([0], cards, entry.caption);
    return { x: box.x, y: box.y, width: box.width, height: box.height, cards, captionBands };
  }

  const col0W = Math.max(1, Math.round(box.width / 2));
  const col1W = Math.max(1, box.width - col0W);
  const cText = (i: number) => list[i]?.caption?.trim() ?? "";

  if (count === 2) {
    const aspectRatios = list
      .map(entry => {
        const w = Math.max(1, entry.img?.naturalWidth || entry.img?.width || 4);
        const h = Math.max(1, entry.img?.naturalHeight || entry.img?.height || 3);
        return h / w;
      })
      .sort((a, b) => a - b);
    const medianRatio = aspectRatios[Math.floor(aspectRatios.length / 2)] ?? 0.75;
    const clampedRatio = Math.max(0.55, Math.min(1.35, medianRatio));
    const rowH = Math.max(16, Math.min(box.height, Math.round((box.width / 2) * clampedRatio)));
    const widths = [col0W, col1W];
    let cursorX = box.x;
    const cards: PhotoCardPlacement<T>[] = list.map((entry, i) => {
      const w = widths[i];
      const card: PhotoCardPlacement<T> = {
        x: cursorX,
        y: box.y,
        width: w,
        height: rowH,
        photoHeight: rowH,
        caption: buildCaption(entry.caption, w),
        img: entry.img,
      };
      cursorX += w;
      return card;
    });
    const c0 = cText(0);
    const c1 = cText(1);
    if (c0 && c0 === c1) {
      pushBand([0, 1], cards, c0);
    } else {
      pushBand([0], cards, c0);
      pushBand([1], cards, c1);
    }
    return { x: box.x, y: box.y, width: box.width, height: box.height, cards, captionBands };
  }

  const row0H = Math.max(1, Math.round(box.height / 2));
  const row1H = Math.max(1, box.height - row0H);

  if (count === 3) {
    // Triangle layout: 1 centered on top row, 2 side-by-side on bottom row (each tile 4:3).
    const topX = box.x + Math.round((box.width - col0W) / 2);
    const rects = [
      { x: topX, y: box.y, w: col0W, h: row0H },
      { x: box.x, y: box.y + row0H, w: col0W, h: row1H },
      { x: box.x + col0W, y: box.y + row0H, w: col1W, h: row1H },
    ];
    const cards: PhotoCardPlacement<T>[] = list.map((entry, i) => {
      const r = rects[i];
      return {
        x: r.x,
        y: r.y,
        width: r.w,
        height: r.h,
        photoHeight: r.h,
        caption: buildCaption(entry.caption, r.w),
        img: entry.img,
      };
    });
    const c0 = cText(0);
    const c1 = cText(1);
    const c2 = cText(2);
    if (c0 && c0 === c1 && c1 === c2) {
      // All 3 same species: omit top caption, render one continuous caption across the bottom 2.
      pushBand([1, 2], cards, c1);
    } else {
      pushBand([0], cards, c0);
      if (c1 && c1 === c2) {
        pushBand([1, 2], cards, c1);
      } else {
        pushBand([1], cards, c1);
        pushBand([2], cards, c2);
      }
    }
    return { x: box.x, y: box.y, width: box.width, height: box.height, cards, captionBands };
  }

  // 4 photos: 2x2 gapless grid filling the exact 4:3 box (each tile 4:3).
  const rects = [
    { x: box.x, y: box.y, w: col0W, h: row0H },
    { x: box.x + col0W, y: box.y, w: col1W, h: row0H },
    { x: box.x, y: box.y + row0H, w: col0W, h: row1H },
    { x: box.x + col0W, y: box.y + row0H, w: col1W, h: row1H },
  ];
  const cards: PhotoCardPlacement<T>[] = list.map((entry, i) => {
    const r = rects[i];
    return {
      x: r.x,
      y: r.y,
      width: r.w,
      height: r.h,
      photoHeight: r.h,
      caption: buildCaption(entry.caption, r.w),
      img: entry.img,
    };
  });
  const c0 = cText(0);
  const c1 = cText(1);
  const c2 = cText(2);
  const c3 = cText(3);
  if (c0 && c0 === c1 && c1 === c2 && c2 === c3) {
    // All 4 same species: omit top row captions, render one continuous caption across the bottom 2.
    pushBand([2, 3], cards, c2);
  } else {
    const botMerged = Boolean(c2 && c2 === c3);
    if (c0 && c0 === c1) {
      pushBand([0, 1], cards, c0);
    } else {
      if (c0 && !(botMerged && c0 === c2)) pushBand([0], cards, c0);
      if (c1 && !(botMerged && c1 === c2)) pushBand([1], cards, c1);
    }
    if (botMerged) {
      pushBand([2, 3], cards, c2);
    } else {
      pushBand([2], cards, c2);
      pushBand([3], cards, c3);
    }
  }
  return { x: box.x, y: box.y, width: box.width, height: box.height, cards, captionBands };
}

// The editor uses a 4:3 placeholder between photo cues.
export function routePhotoBounds(
  aspect: RouteAspectSpec,
  hudInset: number,
  img?: PhotoDimensionLike,
  position?: HudPosition,
  opts?: {
    photoScale?: number;
    caption?: string;
    fontScale?: number;
    fontPreset?: RouteFontPresetId;
    ctx?: CanvasRenderingContext2D | null;
  },
) {
  const layout = routePhotoGroupLayout(
    aspect,
    hudInset,
    [{ img, caption: opts?.caption }],
    position,
    opts,
  );
  const first = layout.cards[0];
  return {
    x: layout.x,
    y: layout.y,
    width: layout.width,
    height: layout.height,
    photoHeight: first.photoHeight,
    caption: first.caption,
  };
}

// Computes the largest unobstructed logical rectangle inside the frame clear of both the HUD box and the photo area.
export function computeRouteSafeFrame(options: {
  aspect: RouteAspectSpec;
  hudInset: number;
  fontScale: number;
  fontPreset?: RouteFontPresetId;
  hudPosition?: HudPosition;
  hudWidthScale?: number;
  photoPosition?: HudPosition;
  photoLeftPosition?: HudPosition;
  photoScale?: number;
  story?: RouteStory;
  routePhotos?: Record<string, StoredRoutePhoto>;
}): RouteSafeFrame {
  const {
    aspect,
    hudInset,
    fontScale,
    hudPosition,
    hudWidthScale = 1,
    photoPosition,
    photoLeftPosition,
    photoScale = 1,
  } = options;
  const { logW, logH } = aspect;
  const inset = Math.max(0, Math.min(30, hudInset));
  const pad = 12;

  const left = Math.round(aspect.deadSide + inset);
  const right = Math.round(logW - aspect.deadSide - inset);
  let top = Math.round(aspect.deadTop + inset);
  let bottom = Math.round(logH - aspect.deadBottom - inset);

  const hud = routeHudBounds(aspect, inset, fontScale, hudPosition, hudWidthScale);

  // On 16:9 widescreen, always keep routes in the unobstructed center stage between the left & right 2-photo boxes
  // and clear of the HUD box.
  if (aspect.id === "16:9") {
    const { right: rBox, left: lBox } = routeWidescreenPhotoBoxes(
      aspect,
      inset,
      photoPosition,
      photoLeftPosition,
      photoScale,
    );
    const first = lBox.x <= rBox.x ? lBox : rBox;
    const second = lBox.x <= rBox.x ? rBox : lBox;
    const centerLeft = Math.max(left, first.x + first.width + pad);
    const centerRight = Math.min(right, second.x - pad);

    let cTop = top;
    let cBottom = bottom;
    const hudOverlapsCenter = hud.x < centerRight && hud.x + hud.width > centerLeft;
    if (hudOverlapsCenter) {
      if (hud.y + hud.height / 2 <= (cTop + cBottom) / 2) {
        cTop = Math.max(cTop, hud.y + hud.height + pad);
      } else {
        cBottom = Math.min(cBottom, hud.y - pad);
      }
    }
    if (centerRight - centerLeft >= 60 && cBottom - cTop >= 48) {
      return { left: centerLeft, top: cTop, right: centerRight, bottom: cBottom };
    }
    const leftOfRight = { left, top: cTop, right: Math.min(right, rBox.x - pad), bottom: cBottom };
    if (leftOfRight.right - leftOfRight.left >= 60 && cBottom - cTop >= 48) return leftOfRight;
    const rightOfLeft = { left: Math.max(left, lBox.x + lBox.width + pad), top: cTop, right, bottom: cBottom };
    if (rightOfLeft.right - rightOfLeft.left >= 60 && cBottom - cTop >= 48) return rightOfLeft;
    return { left, top: cTop, right, bottom: cBottom };
  }

  const hudCenterY = hud.y + hud.height / 2;
  if (hudCenterY <= (top + bottom) / 2) {
    top = Math.max(top, hud.y + hud.height + pad);
  } else {
    bottom = Math.min(bottom, hud.y - pad);
  }

  const photoArea = routePhotoAreaBounds(aspect, inset, photoPosition, photoScale);

  const pMinX = photoArea.x;
  const pMinY = photoArea.y;
  const pMaxX = photoArea.x + photoArea.width;
  const pMaxY = photoArea.y + photoArea.height;

  const overlapsPhoto = pMinX < right && pMaxX > left && pMinY < bottom && pMaxY > top;
  if (overlapsPhoto) {
    const clampRect = (l: number, t: number, r: number, b: number): RouteSafeFrame => ({
      left: Math.round(l),
      top: Math.round(t),
      right: Math.round(r),
      bottom: Math.round(b),
    });
    const area = (r: RouteSafeFrame) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);

    const above = clampRect(left, top, right, Math.min(bottom, pMinY - pad));
    const below = clampRect(left, Math.max(top, pMaxY + pad), right, bottom);
    const rightOf = clampRect(Math.max(left, pMaxX + pad), top, right, bottom);
    const leftOf = clampRect(left, top, Math.min(right, pMinX - pad), bottom);

    const minUsableW = Math.round(logW * 0.34);
    const minUsableH = Math.round(logH * 0.16);
    const usable = [above, below, rightOf, leftOf].filter(
      c => c.right - c.left >= minUsableW && c.bottom - c.top >= minUsableH,
    );
    if (usable.length > 0) {
      const score = (c: RouteSafeFrame) => {
        const w = c.right - c.left;
        const h = c.bottom - c.top;
        const isFullWidth = w >= (right - left) * 0.9;
        return w * h * (isFullWidth ? 1.15 : 1);
      };
      usable.sort((a, b) => score(b) - score(a));
      return usable[0];
    }

    const bestVertical = area(above) >= area(below) ? above : below;
    if (bestVertical.bottom - bestVertical.top >= 48) return bestVertical;
    const bestAny = [above, below, rightOf, leftOf].sort((a, b) => area(b) - area(a))[0];
    if (bestAny.right - bestAny.left >= 48 && bestAny.bottom - bestAny.top >= 48) return bestAny;
  }

  return { left, top, right, bottom };
}

// Both preview and export draw in the aspect preset's logical coordinate space.
export function drawRouteOverlay(ctx: CanvasRenderingContext2D, options: {
  plan: ReturnType<typeof buildPlaybackPlan>;
  story: RouteStory;
  stats: ReturnType<typeof computeCumulativeHudStats> | null;
  activeIdx: number;
  liveDistanceKm: number;
  fade: number;
  aspect: RouteAspectSpec;
  fontPreset: RouteFontPresetId;
  fontScale: number;
  hudInset: number;
  hudPosition?: HudPosition;
  hudWidthScale?: number;
  photoPosition?: HudPosition;
  photoLeftPosition?: HudPosition;
  photoScale?: number;
  mapStyle: MapStyleId;
  isKo: boolean;
  photo: ReturnType<typeof sampleRoutePhoto>;
  photoImage?: HTMLImageElement;
  photoImages?: Map<string, HTMLImageElement> | Record<string, HTMLImageElement>;
  collagePartIds?: Record<string, string[]>;
}) {
  const { plan, story, stats, activeIdx, liveDistanceKm, fade, aspect, mapStyle, isKo, photo, photoImage, photoImages, collagePartIds } = options;
  const { logW, logH } = aspect;
  const { bodyFont: CANVAS_FONT, displayFont: DISPLAY_FONT } = ROUTE_FONT_PRESETS[options.fontPreset];
  const isDark = Boolean(MAP_STYLES[mapStyle].isDark);
  const events = story.events;
  const hudInset = Math.max(0, Math.min(30, options.hudInset));
  const bounds = routeHudBounds(aspect, hudInset, options.fontScale, options.hudPosition, options.hudWidthScale);
  const { fontScale } = bounds;
  const hudRadius = 2;
  const strokeHudBorder = (ctx: CanvasRenderingContext2D) => {
    ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.28)" : "rgba(15, 23, 42, 0.2)";
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  const drawBottomHud = (ctx: CanvasRenderingContext2D, activeIdx: number, liveDistanceKm: number) => {
    const te = activeIdx >= 0 ? plan.timedEvents[activeIdx] : null;


    // Find the most recent actual visit stop so return-home legs never display "집"
    let displayStop = te?.ev.stop ?? null;
    if (!displayStop && activeIdx >= 0) {
      for (let i = activeIdx; i >= 0; i--) {
        const s = plan.timedEvents[i].ev.stop;
        if (s) {
          displayStop = s;
          break;
        }
      }
    }

    const dateText = formatHudDate(te?.ev.date) || "LiferAtlas";
    const titleText = displayStop
      ? displayStop.countryLabel && displayStop.label !== displayStop.countryLabel
        ? `${displayStop.countryLabel} · ${displayStop.label}`
        : displayStop.label
      : "";
    const countryCc = displayStop ? (displayStop.cc || (displayStop.isKorea ? "KR" : "")) : "";
    const countryInfo = countryCc ? stats?.countryStats?.[countryCc] : undefined;
    const countryPrefix = displayStop ? displayStop.countryLabel || (isKo ? "한국" : "South Korea") : "";
    const cSp = countryInfo?.species ?? (displayStop?.isOverseas ? (te?.ev.overseasTripSpecies ?? displayStop.speciesCount) : 0);
    const cChk = countryInfo?.checklists ?? (displayStop?.isOverseas ? (te?.ev.overseasTripChecklists ?? displayStop.checklistCount) : 0);
    const subText =
      displayStop && (cSp > 0 || cChk > 0)
        ? isKo
          ? `${countryPrefix} ${cSp.toLocaleString()}종 · 체크리스트 ${cChk.toLocaleString()}개`
          : `${countryPrefix} ${cSp.toLocaleString()} species · ${cChk.toLocaleString()} ${cChk === 1 ? "checklist" : "checklists"}`
        : "";

    const spCount = stats?.totalSpecies ?? 0;
    const chkCount = stats?.totalChecklists ?? 0;
    const rLine1 = isKo ? `${spCount.toLocaleString()}종` : `${spCount.toLocaleString()} species`;
    const rLine2 = isKo
      ? `체크리스트 ${chkCount.toLocaleString()}개`
      : `${chkCount.toLocaleString()} ${chkCount === 1 ? "checklist" : "checklists"}`;
    const rLine3 = `${Math.round(liveDistanceKm).toLocaleString("en-US")} km`;

    const mainColor = isDark ? "#f8fafc" : "#1e293b";
    const subColor = isDark ? "rgba(248, 250, 252, 0.78)" : "rgba(30, 41, 59, 0.76)";
    const dividerColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";

    const lFont1 = 11 * fontScale;
    const lFont2 = 10 * fontScale;
    const lFont3 = 8.5 * fontScale;
    const rFont1 = 11.5 * fontScale;
    const rFont2 = 9.5 * fontScale;
    const brandFont = 6.8 * Math.min(1.3, fontScale);

    ctx.save();
    const { x: bx, y: by, width: boxW, height: boxH } = bounds;
    const padX = Math.min(11, Math.max(7, Math.round(boxW * 0.04)));
    const maxRightW = Math.max(44, Math.round((boxW - padX * 2 - 14) * 0.48));

    ctx.font = `400 ${rFont1}px ${CANVAS_FONT}`;
    const rw1 = ctx.measureText(rLine1).width;
    ctx.font = `400 ${rFont2}px ${CANVAS_FONT}`;
    const rw2 = ctx.measureText(rLine2).width;
    const rw3 = ctx.measureText(rLine3).width;
    const rightColW = Math.min(maxRightW, Math.max(rw1, rw2, rw3, Math.min(maxRightW, 76 * Math.min(1.3, fontScale))));

    const padY = Math.round(8 * fontScale);
    const dividerX = bx + boxW - rightColW - padX - 6;
    const leftMaxW = Math.max(24, dividerX - (bx + padX) - 6);

    // Sleek LiferAtlas label sits neatly inside the top dead zone just above the safe-zone line
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.font = `400 ${brandFont}px ${DISPLAY_FONT}`;
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 4;
    ctx.fillStyle = isDark || mapStyle === "satellite" ? "rgba(248, 250, 252, 0.86)" : "rgba(15, 23, 42, 0.78)";
    ctx.fillText("LiferAtlas", bx + 1, by - 4);
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;

    // High-contrast crisp square eBird-style HUD card inside safe zone
    ctx.shadowColor = isDark ? "rgba(0, 0, 0, 0.42)" : "rgba(15, 23, 42, 0.16)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    drawRoundedRect(ctx, bx, by, boxW, boxH, hudRadius);
    ctx.fillStyle = isDark ? "rgba(7, 15, 28, 0.86)" : "rgba(255, 255, 255, 0.93)";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    strokeHudBorder(ctx);

    // Subtle vertical hairline divider between left & right columns
    ctx.strokeStyle = dividerColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(dividerX, by + padY);
    ctx.lineTo(dividerX, by + boxH - padY);
    ctx.stroke();

    const innerH = boxH - padY * 2;
    const rowY1 = by + padY + innerH * (1 / 6);
    const rowY2 = by + padY + innerH * (3 / 6);
    const rowY3 = by + padY + innerH * (5 / 6);

    // Left column: date + location + country cumulative species/checklists
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    if (subText) {
      ctx.font = `400 ${lFont1}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(dateText, bx + padX, rowY1, leftMaxW);
      ctx.font = `400 ${lFont2}px ${DISPLAY_FONT}`;
      ctx.fillText(titleText, bx + padX, rowY2, leftMaxW);
      ctx.font = `400 ${lFont3}px ${CANVAS_FONT}`;
      ctx.fillStyle = subColor;
      ctx.fillText(subText, bx + padX, rowY3, leftMaxW);
    } else if (titleText) {
      ctx.font = `400 ${lFont1}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(dateText, bx + padX, by + padY + innerH * 0.3, leftMaxW);
      ctx.font = `400 ${lFont2}px ${DISPLAY_FONT}`;
      ctx.fillText(titleText, bx + padX, by + padY + innerH * 0.72, leftMaxW);
    } else {
      ctx.font = `400 ${lFont1}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(dateText, bx + padX, by + boxH / 2, leftMaxW);
    }

    // Right column: cumulative species / checklists / distance
    ctx.textAlign = "right";
    ctx.font = `400 ${rFont1}px ${CANVAS_FONT}`;
    ctx.fillStyle = mainColor;
    ctx.fillText(rLine1, bx + boxW - padX, rowY1, rightColW);
    ctx.font = `400 ${rFont2}px ${CANVAS_FONT}`;
    ctx.fillStyle = subColor;
    ctx.fillText(rLine2, bx + boxW - padX, rowY2, rightColW);
    ctx.fillText(rLine3, bx + boxW - padX, rowY3, rightColW);
    ctx.restore();
  };

  const drawBottomPhoto = (ctx: CanvasRenderingContext2D) => {
    const active = photo;
    if (!active) return;
    const rawItems = active.items?.length
      ? active.items
      : [{ photoId: active.photoId, caption: active.caption }];
    const resolveImage = (photoId: string): HTMLImageElement | undefined => {
      if (photoImages instanceof Map) return photoImages.get(photoId);
      if (photoImages && photoId in photoImages) return photoImages[photoId];
      if (photoImage && photoId === active.photoId) return photoImage;
      return undefined;
    };
    const resolved = rawItems
      .map(item => ({ img: resolveImage(item.photoId), caption: item.caption }))
      .filter((entry): entry is { img: HTMLImageElement; caption: string | undefined } => Boolean(entry.img));
    if (!resolved.length) return;

    let collageParts: HTMLImageElement[] | undefined;
    if (aspect.id === "16:9" && rawItems.length === 1) {
      const partIds = collagePartIds?.[rawItems[0].photoId];
      if (partIds && partIds.length >= 2) {
        const partImgs = partIds
          .map(id => resolveImage(id))
          .filter((img): img is HTMLImageElement => Boolean(img));
        if (partImgs.length >= 2) collageParts = partImgs;
      }
    }

    const group = routePhotoGroupLayout(aspect, hudInset, resolved, options.photoPosition, {
      photoScale: options.photoScale,
      fontScale: options.fontScale,
      fontPreset: options.fontPreset,
      ctx,
      collageParts,
      leftPosition: options.photoLeftPosition,
    });

    ctx.save();
    ctx.globalAlpha *= active.opacity;

    const drawCardImage = (card: PhotoCardPlacement<HTMLImageElement>) => {
      if (!card.img) return;
      const { x: bx, y: by, width: drawW, height: drawH } = card;
      const natW = Math.max(1, card.img.naturalWidth || card.img.width || 1);
      const natH = Math.max(1, card.img.naturalHeight || card.img.height || 1);
      if (natW / natH < drawW / drawH - 0.02) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(bx, by, drawW, drawH);
        const fitScale = Math.min(drawW / natW, drawH / natH);
        const dw = natW * fitScale;
        const dh = natH * fitScale;
        ctx.drawImage(card.img, 0, 0, natW, natH, bx + (drawW - dw) / 2, by + (drawH - dh) / 2, dw, dh);
      } else {
        const coverScale = Math.max(drawW / natW, drawH / natH);
        const sw = drawW / coverScale;
        const sh = drawH / coverScale;
        ctx.drawImage(card.img, (natW - sw) / 2, (natH - sh) / 2, sw, sh, bx, by, drawW, drawH);
      }
    };

    const drawCaptionBand = (band: PhotoCaptionBand) => {
      const { x: bx, bottomY, width: drawW, maxHeight, caption } = band;
      const capH = Math.min(maxHeight, caption.height);
      const capY = bottomY - capH;
      ctx.fillStyle = "rgba(7, 15, 28, 0.74)";
      ctx.fillRect(bx, capY, drawW, capH);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(bx, capY + 0.5);
      ctx.lineTo(bx + drawW, capY + 0.5);
      ctx.stroke();

      ctx.font = `400 ${caption.fontSize}px ${CANVAS_FONT}`;
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const maxTextW = Math.max(12, drawW - caption.padX * 2);
      const blockH = caption.lines.length * caption.lineHeight;
      const startY = capY + (capH - blockH) / 2;
      for (let i = 0; i < caption.lines.length; i++) {
        const lineY = startY + caption.lineHeight * (i + 0.5);
        ctx.fillText(caption.lines[i], bx + drawW / 2, lineY, maxTextW);
      }
    };

    const hasSeparatePanels = aspect.id === "16:9" && group.cards.some(c => c.panel === "left");

    const drawPanelGroup = (panelCards: PhotoCardPlacement<HTMLImageElement>[], panelBands: PhotoCaptionBand[]) => {
      if (!panelCards.length) return;
      const stripX = panelCards.reduce((min, c) => Math.min(min, c.x), Infinity);
      const stripY = panelCards.reduce((min, c) => Math.min(min, c.y), Infinity);
      const stripRight = panelCards.reduce((max, c) => Math.max(max, c.x + c.width), -Infinity);
      const stripBottom = panelCards.reduce((max, c) => Math.max(max, c.y + c.height), -Infinity);
      const stripW = stripRight - stripX;
      const stripH = stripBottom - stripY;

      drawRoundedRect(ctx, stripX, stripY, stripW, stripH, hudRadius);
      ctx.save();
      ctx.clip();
      for (const card of panelCards) {
        drawCardImage(card);
      }
      // Draw 1px hairline dividers between touching tiles inside this panel
      ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.2)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const card of panelCards) {
        if (card.x > stripX) {
          ctx.moveTo(card.x + 0.5, card.y);
          ctx.lineTo(card.x + 0.5, card.y + card.height);
        }
        if (card.y > stripY) {
          ctx.moveTo(card.x, card.y + 0.5);
          ctx.lineTo(card.x + card.width, card.y + 0.5);
        }
      }
      ctx.stroke();
      for (const band of panelBands) {
        drawCaptionBand(band);
      }
      ctx.restore();
      drawRoundedRect(ctx, stripX, stripY, stripW, stripH, hudRadius);
      strokeHudBorder(ctx);
    };

    if (hasSeparatePanels) {
      const rightIndices = new Set<number>();
      const leftIndices = new Set<number>();
      const rightCards: PhotoCardPlacement<HTMLImageElement>[] = [];
      const leftCards: PhotoCardPlacement<HTMLImageElement>[] = [];
      group.cards.forEach((card, i) => {
        if (card.panel === "left") {
          leftIndices.add(i);
          leftCards.push(card);
        } else {
          rightIndices.add(i);
          rightCards.push(card);
        }
      });
      const rightBands = group.captionBands.filter(b => b.cardIndices.some(i => rightIndices.has(i)));
      const leftBands = group.captionBands.filter(b => b.cardIndices.some(i => leftIndices.has(i)));
      drawPanelGroup(rightCards, rightBands);
      drawPanelGroup(leftCards, leftBands);
    } else if (aspect.id !== "16:9" && group.cards.length === 3) {
      // Triangle layout: top card drawn standalone so top-left/top-right corners stay transparent;
      // bottom 2 cards drawn as one joined strip so a merged caption spans seamlessly across both.
      const [topCard, botLeft, botRight] = group.cards;
      const topBands = group.captionBands.filter(b => b.cardIndices.includes(0));
      const botBands = group.captionBands.filter(b => !b.cardIndices.includes(0));
      drawPanelGroup([topCard], topBands);
      drawPanelGroup([botLeft, botRight], botBands);
    } else {
      drawPanelGroup(group.cards, group.captionBands);
    }
    ctx.restore();
  };

  const drawFinaleLetterbox = (ctx: CanvasRenderingContext2D, fadeU: number, totalDistanceKm: number) => {
    if (fadeU <= 0.01) return;
    const firstDate = events[0]?.date ?? "";
    const lastDate = events[events.length - 1]?.date ?? "";
    const firstYear = firstDate.slice(0, 4);
    const lastYear = lastDate.slice(0, 4);
    const yearTitle = firstYear && lastYear && firstYear !== lastYear ? `${firstYear} – ${lastYear}` : lastYear || "LiferAtlas";
    const finalStats = stats;
    const summaryLine = finalStats
      ? isKo
        ? `${finalStats.totalSpecies.toLocaleString()}종  ·  체크리스트 ${finalStats.totalChecklists.toLocaleString()}개  ·  ${Math.round(totalDistanceKm).toLocaleString("en-US")} km`
        : `${finalStats.totalSpecies.toLocaleString()} species  ·  ${finalStats.totalChecklists.toLocaleString()} ${finalStats.totalChecklists === 1 ? "checklist" : "checklists"}  ·  ${Math.round(totalDistanceKm).toLocaleString("en-US")} km`
      : "";

    const mainColor = isDark ? "#f8fafc" : "#1e293b";
    const subColor = isDark ? "rgba(248, 250, 252, 0.76)" : "rgba(30, 41, 59, 0.74)";

    ctx.save();
    ctx.globalAlpha = fadeU;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Top letterbox title
    const topY =
      aspect.id === "9:16"
        ? Math.round(108 + 8 * fontScale)
        : Math.round(aspect.deadTop + 18 + 8 * fontScale);
    ctx.font = `400 ${20 * fontScale}px ${DISPLAY_FONT}`;
    ctx.fillStyle = mainColor;
    ctx.fillText(yearTitle, logW / 2, topY);

    // Bottom letterbox summary + LiferAtlas brand
    const summaryY =
      aspect.id === "9:16"
        ? Math.round(452 - 5 * fontScale)
        : Math.round(logH - aspect.deadBottom - 20 - 4 * fontScale);
    if (summaryLine) {
      ctx.font = `400 ${11 * fontScale}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(summaryLine, logW / 2, summaryY, logW - 36);
    }
    ctx.font = `400 ${7 * Math.min(1.3, fontScale)}px ${DISPLAY_FONT}`;
    ctx.fillStyle = subColor;
    const brandMaxY = aspect.id === "9:16" ? 478 : logH - 10;
    ctx.fillText("LiferAtlas", logW / 2, Math.min(brandMaxY, summaryY + Math.round(12 * fontScale + 4)));
    ctx.restore();
  };

  if (fade < 0.99) {
    ctx.save();
    ctx.globalAlpha = 1 - fade;
    drawBottomHud(ctx, activeIdx, liveDistanceKm);
    drawBottomPhoto(ctx);
    ctx.restore();
  }
  drawFinaleLetterbox(ctx, fade, liveDistanceKm);
}

export async function exportRouteVideo(opts: {
  map: Leaflet.Map;
  mapStyle: MapStyleId;
  story: RouteStory;
  home: RoutePoint | null;
  durationSec: number;
  lang: Lang;
  isTouchMobile: boolean;
  labelTag: string;
  showStatsHud?: boolean;
  dotScale?: number;
  lineScale?: number;
  photoDurationSec: number;
  fontScale?: number;
  fontPreset?: RouteFontPresetId;
  hudInset?: number;
  hudPosition?: HudPosition;
  hudWidthScale?: number;
  photoPosition?: HudPosition;
  photoLeftPosition?: HudPosition;
  photoScale?: number;
  aspectRatio?: RouteAspectId;
  routePhotos?: Record<string, StoredRoutePhoto>;
  viewMode?: "2d" | "globe";
  detailMode?: RouteDetailMode;
  abort: VideoAbortHandle;
  onPhase: (state: { phase: "prep" | "record"; progress: number }) => void;
}): Promise<File | null> {
  const {
    mapStyle,
    story,
    home,
    durationSec,
    lang,
    isTouchMobile,
    labelTag,
    showStatsHud = false,
    viewMode = "2d",
    detailMode = "detailed",
    abort,
    onPhase,
  } = opts;
  const dotScale = Math.max(0.3, Math.min(2.5, (opts.dotScale ?? 1) * ROUTE_DOT_BASE));
  const lineScale = Math.max(0.3, Math.min(2.5, (opts.lineScale ?? 1) * ROUTE_LINE_BASE));
  const aspect = ROUTE_ASPECT_PRESETS[opts.aspectRatio ?? "9:16"] ?? ROUTE_ASPECT_PRESETS["9:16"];
  const logW = aspect.logW;
  const logH = aspect.logH;
  const fontSpec = ROUTE_FONT_PRESETS[opts.fontPreset ?? "source"] ?? ROUTE_FONT_PRESETS.source;
  const CANVAS_FONT = fontSpec.bodyFont;
  const isKo = lang === "ko";
  const events = story.events;
  if (!events.length) return null;

  // Ensure selected web fonts are ready before rendering frames into the MP4 canvas
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await Promise.race([document.fonts.ready, new Promise(resolve => window.setTimeout(resolve, 1500))]);
  }

  // Exact aspect-ratio video dimensions (multiples of 16)
  const outW = isTouchMobile ? aspect.mobileW : aspect.desktopW;
  const outH = isTouchMobile ? aspect.mobileH : aspect.desktopH;
  const sx = outW / logW;
  const sy = outH / logH;

  const safeFrame = computeRouteSafeFrame({
    aspect,
    hudInset: opts.hudInset ?? 16,
    fontScale: opts.fontScale ?? 1,
    fontPreset: opts.fontPreset ?? "source",
    hudPosition: opts.hudPosition,
    hudWidthScale: opts.hudWidthScale,
    photoPosition: opts.photoPosition,
    photoLeftPosition: opts.photoLeftPosition,
    photoScale: opts.photoScale,
    story,
    routePhotos: opts.routePhotos,
  });
  const plan = buildPlaybackPlan(story, home, durationSec, logW, logH, detailMode, safeFrame);
  const cfg = MAP_STYLES[mapStyle];
  const isDark = Boolean(cfg.isDark);
  const useGlobe = viewMode === "globe";
  const tileCache = new Map<string, CorsTileImage>();
  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return null;

  const globeRenderer = useGlobe ? new GlobeRenderer() : null;
  const globeStore = useGlobe ? new GlobeTileStore() : null;
  let globeDetailCapZ = 10;
  let finale2DCanvas: HTMLCanvasElement | null = null;
  let finale2DCtx: CanvasRenderingContext2D | null = null;
  if (useGlobe) {
    finale2DCanvas = document.createElement("canvas");
    finale2DCanvas.width = outW;
    finale2DCanvas.height = outH;
    finale2DCtx = finale2DCanvas.getContext("2d");
  }

  const maxNative = cfg.maxNativeZoom ?? cfg.maxZoom;
  const rawTiers = [2, 4, 6, 8, 10, 12];
  const tiers = [...new Set(rawTiers.map(z => Math.max(1, Math.min(maxNative, z))))].sort((a, b) => a - b);
  let activeTiers = tiers;

  // Preload all referenced route photo images (plus collage parts for 16:9 split layout) before encoding frames
  const photoImageMap = new Map<string, HTMLImageElement>();
  const collagePartIds: Record<string, string[]> = {};
  const photoDict = opts.routePhotos ?? {};
  const referencedPhotoIds = new Set<string>();
  const partDataUrlById = new Map<string, string>();
  for (const ev of events) {
    if (ev.activePhoto?.photoId) referencedPhotoIds.add(ev.activePhoto.photoId);
    for (const item of ev.activePhoto?.items ?? []) {
      if (item.photoId) referencedPhotoIds.add(item.photoId);
    }
  }
  if (aspect.id === "16:9") {
    for (const pid of [...referencedPhotoIds]) {
      const stored = photoDict[pid];
      if (stored?.parts && stored.parts.length >= 2) {
        collagePartIds[pid] = stored.parts.map(p => p.id);
        for (const part of stored.parts) {
          if (part.id && part.dataUrl) {
            partDataUrlById.set(part.id, part.dataUrl);
            referencedPhotoIds.add(part.id);
          }
        }
      }
    }
  }
  await Promise.all(
    [...referencedPhotoIds].map(async pid => {
      const dataUrl = photoDict[pid]?.dataUrl ?? partDataUrlById.get(pid);
      if (!dataUrl) return;
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("photo load failed"));
          el.src = dataUrl;
        });
        photoImageMap.set(pid, img);
      } catch {
        // Ignore broken photo
      }
    }),
  );

  try {
    onPhase({ phase: "prep", progress: 0 });
    if (useGlobe && globeStore) {
      // Also preload 2D overview tiles (at HD zoom = round(overview.zoom)+1) so finale dissolves into crisp 2D Map
      const ovZ = Math.max(2, Math.min(maxNative, Math.round(plan.overview.zoom) + 1));
      const extraOverviewTiles: { z: number; x: number; y: number }[] = [];
      for (const z of [4, Math.max(4, ovZ - 1), ovZ]) {
        if (z <= 3 || z > maxNative) continue;
        for (const tile of visibleTilesForCamera(plan.overview, z, logW, logH)) {
          extraOverviewTiles.push(tile);
        }
      }
      globeDetailCapZ = await globeStore.preloadForPlan(
        mapStyle,
        plan,
        abort,
        progress => {
          onPhase({ phase: "prep", progress });
        },
        isTouchMobile,
        extraOverviewTiles,
      );
      if (abort.cancelled) return null;
    } else {
      // Prioritize HD tiles for every steady scene (zoom + 1 for crisp 2x/2.8x retina video!)
      // without letting fleeting camera transitions blow the tile budget and downgrade scene quality.
      const steadyCams: CameraState[] = [];
      const transitCams: CameraState[] = [];
      const seenSteady = new Set<string>();
      for (let i = 0; i < plan.samples.length; i++) {
        const cam = plan.samples[i];
        const prev = i > 0 ? plan.samples[i - 1] : cam;
        const next = i < plan.samples.length - 1 ? plan.samples[i + 1] : cam;
        const isSteady =
          Math.abs(cam.zoom - prev.zoom) < 0.02 &&
          Math.abs(cam.zoom - next.zoom) < 0.02 &&
          Math.abs(cam.lat - prev.lat) < 0.02 &&
          Math.abs(cam.pacLon - prev.pacLon) < 0.02;
        if (isSteady) {
          const sk = `${cam.lat.toFixed(2)}|${cam.pacLon.toFixed(2)}|${cam.zoom.toFixed(2)}`;
          if (!seenSteady.has(sk)) {
            seenSteady.add(sk);
            steadyCams.push(cam);
          }
        } else if (i % 3 === 0) {
          transitCams.push(cam);
        }
      }
      steadyCams.push(plan.overview);

      const baseZ = Math.min(2, maxNative);
      const collectTilesForBudget = (hdBoost: number, capZ: number, includeTransitMid: boolean) => {
        const needed = new Map<string, { z: number; x: number; y: number }>();
        const addTile = (z: number, x: number, y: number) => {
          const n = Math.pow(2, z);
          if (y < 0 || y >= n) return;
          const wx = ((x % n) + n) % n;
          const key = `${z}/${wx}/${y}`;
          if (!needed.has(key)) needed.set(key, { z, x: wx, y });
        };
        const nBase = Math.pow(2, baseZ);
        for (let ty = 0; ty < nBase; ty++) {
          for (let tx = 0; tx < nBase; tx++) {
            addTile(baseZ, tx, ty);
          }
        }
        // Priority 1: Crisp HD tiles for every steady scene + overview
        for (const cam of steadyCams) {
          const targetZ = Math.max(baseZ, Math.min(capZ, Math.round(cam.zoom) + hdBoost));
          for (const t of visibleTilesForCamera(cam, targetZ, logW, logH)) addTile(targetZ, t.x, t.y);
          // Also include a coarser fallback 2 levels down (when > baseZ) so edges during transitions stay sharp
          const midZ = Math.max(baseZ + 2, targetZ - 2);
          if (midZ > baseZ && midZ < targetZ) {
            for (const t of visibleTilesForCamera(cam, midZ, logW, logH)) addTile(midZ, t.x, t.y);
          }
        }
        // Priority 2: Mid-res tiles along fast transitions (z=4, z=6)
        if (includeTransitMid) {
          for (const cam of transitCams) {
            const tz = Math.max(baseZ, Math.min(6, Math.ceil(cam.zoom)));
            for (const z of [4, 6]) {
              if (z <= baseZ || z > tz || z > capZ) continue;
              for (const t of visibleTilesForCamera(cam, z, logW, logH)) addTile(z, t.x, t.y);
            }
          }
        }
        return needed;
      };

      const maxTileBudget = isTouchMobile ? 760 : 1200;
      const capMax = Math.min(13, maxNative);
      let finalTiles = collectTilesForBudget(1, capMax, true);
      if (finalTiles.size > maxTileBudget) {
        finalTiles = collectTilesForBudget(1, capMax, false);
      }
      if (finalTiles.size > maxTileBudget) {
        finalTiles = collectTilesForBudget(0, Math.min(12, capMax), true);
      }
      if (finalTiles.size > maxTileBudget) {
        finalTiles = collectTilesForBudget(0, Math.min(12, capMax), false);
      }
      if (finalTiles.size > maxTileBudget) {
        finalTiles = collectTilesForBudget(0, Math.min(10, capMax), false);
      }

      const fetchOneTile = async (t: { z: number; x: number; y: number }, forceReload = false) => {
        const url = buildTileUrl(cfg, t.z, t.x, t.y);
        const primary = await loadCorsTile(url, {
          retries: forceReload ? 1 : 2,
          forceReload,
          isCancelled: () => abort.cancelled,
        });
        if (primary || abort.cancelled) return primary;
        if (mapStyle !== "blank") {
          const fallbackUrl = buildTileUrl(MAP_STYLES.blank, Math.min(t.z, MAP_STYLES.blank.maxZoom), t.x, t.y);
          return loadCorsTile(fallbackUrl, {
            retries: 1,
            forceReload: true,
            isCancelled: () => abort.cancelled,
          });
        }
        return null;
      };

      const tileEntries = [...finalTiles.entries()];
      let loaded = 0;
      const totalTiles = Math.max(1, tileEntries.length);
      const failedEntries: [string, { z: number; x: number; y: number }][] = [];
      const concurrency = isTouchMobile ? 8 : 12;

      const tasks = tileEntries.map(([key, t]) => async () => {
        if (abort.cancelled) return;
        const img = await fetchOneTile(t);
        if (img) {
          tileCache.set(key, img);
        } else if (!abort.cancelled) {
          failedEntries.push([key, t]);
        }
        loaded++;
        onPhase({ phase: "prep", progress: Math.min(95, Math.round((loaded / totalTiles) * 95)) });
      });
      await runWithConcurrency(tasks, concurrency);
      if (abort.cancelled) return null;

      // Second-pass reload retry for any tiles that failed on mobile networks
      if (failedEntries.length > 0) {
        let retried = 0;
        const retryTasks = failedEntries.map(([key, t]) => async () => {
          if (abort.cancelled) return;
          const img = await fetchOneTile(t, true);
          if (img) tileCache.set(key, img);
          retried++;
          onPhase({ phase: "prep", progress: 95 + Math.round((retried / failedEntries.length) * 5) });
        });
        await runWithConcurrency(retryTasks, 4);
      }
      if (abort.cancelled) return null;
      onPhase({ phase: "prep", progress: 100 });

      const loadedZoomSet = new Set<number>();
      let baseLoadedCount = 0;
      for (const k of tileCache.keys()) {
        const z = Number(k.split("/")[0]);
        if (Number.isFinite(z)) loadedZoomSet.add(z);
        if (z === baseZ) baseLoadedCount++;
      }
      activeTiers = [...loadedZoomSet].sort((a, b) => a - b);
      if (baseLoadedCount === 0 && activeTiers.length === 0) {
        throw new Error("Map tiles failed to load");
      }
    }

    // Pre-cache cumulative HUD snapshots (kept ready even when showStatsHud === false)
    const hudSnapshots = events.map((_, idx) => computeCumulativeHudStats(events, idx, lang));

    const drawTileLayer = (
      ctx: CanvasRenderingContext2D,
      cam: CameraState,
      tierZ: number,
      getTile?: (z: number, wx: number, y: number) => CorsTileImage | undefined,
    ) => {
      const nTiles = Math.pow(2, tierZ);
      const worldPx = 256 * Math.pow(2, cam.zoom);
      const centerX = lonToMercX(cam.pacLon) * worldPx;
      const centerY = latToMercY(cam.lat) * worldPx;
      const tileCss = 256 * Math.pow(2, cam.zoom - tierZ);
      const originX = centerX - logW / 2;
      const originY = centerY - logH / 2;

      const tiles = visibleTilesForCamera(cam, tierZ, logW, logH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      for (const tile of tiles) {
        const wx = ((tile.x % nTiles) + nTiles) % nTiles;
        const img = getTile ? getTile(tierZ, wx, tile.y) : tileCache.get(`${tierZ}/${wx}/${tile.y}`);
        if (!img) continue;
        const dx = tile.x * tileCss - originX;
        const dy = tile.y * tileCss - originY;
        ctx.drawImage(img, dx, dy, tileCss + 0.5, tileCss + 0.5);
      }
    };

    const drawStatsHud = (ctx: CanvasRenderingContext2D, eventIdx: number) => {
      const stats = eventIdx >= 0 ? hudSnapshots[eventIdx] : null;
      const total = stats?.totalSpecies ?? 0;
      const krTotal = stats?.koreaSpecies ?? 0;
      const krRegs = stats?.koreaRegions.slice(0, 9) ?? [];
      const extraKr = Math.max(0, (stats?.koreaRegions.length ?? 0) - krRegs.length);
      const osList = stats?.overseasCountries.slice(0, 8) ?? [];

      const lines: { text: string; indent?: boolean; bold?: boolean; accent?: string }[] = [];
      lines.push({ text: isKo ? `총 ${total.toLocaleString()}종` : `Total ${total.toLocaleString()}`, bold: true, accent: "#163042" });

      if (krTotal > 0 || krRegs.length > 0) {
        lines.push({ text: isKo ? `한국 ${krTotal.toLocaleString()}종` : `South Korea ${krTotal.toLocaleString()}`, bold: true, accent: "#0f766e" });
        for (const r of krRegs) {
          lines.push({ text: isKo ? `${r.label} ${r.visits}회` : `${r.label} ${r.visits}×`, indent: true });
        }
        if (extraKr > 0) {
          lines.push({ text: isKo ? `외 ${extraKr}곳` : `+${extraKr} more`, indent: true });
        }
      }
      for (const c of osList) {
        lines.push({
          text: isKo ? `${c.label} ${c.visits}회 ${c.species}종` : `${c.label} ${c.visits}× · ${c.species}`,
          bold: true,
          accent: "#4338ca",
        });
      }

      const padX = 9;
      const padY = 8;
      const lineH = 12.5;
      let maxW = 92;
      ctx.save();
      for (const l of lines) {
        ctx.font = `${l.bold ? 800 : 600} ${l.bold ? 10 : 9}px ${CANVAS_FONT}`;
        const w = ctx.measureText(l.text).width + (l.indent ? 8 : 0);
        if (w > maxW) maxW = w;
      }
      const boxW = Math.min(168, maxW + padX * 2);
      const boxH = padY * 2 + lines.length * lineH + (krTotal > 0 || osList.length > 0 ? 4 : 0);
      const bx = logW - boxW - 10;
      const by = 12;

      ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 2;
      drawRoundedRect(ctx, bx, by, boxW, boxH, 9);
      ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "rgba(203, 213, 225, 0.9)";
      ctx.lineWidth = 0.8;
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      let cy = by + padY + lineH * 0.5;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (i === 1 && (krTotal > 0 || osList.length > 0)) cy += 3;
        ctx.font = `${l.bold ? 800 : 600} ${l.bold ? 10 : 9}px ${CANVAS_FONT}`;
        ctx.fillStyle = l.accent ?? "#334155";
        ctx.fillText(l.text, bx + padX + (l.indent ? 8 : 0), cy, boxW - padX * 2 - (l.indent ? 8 : 0));
        cy += lineH;
      }
      ctx.restore();
    };

    const paintOverlay = (activeIdx: number, liveDistanceKm: number, fade: number, elapsedMs: number) => {
      const photo = sampleRoutePhoto(plan, elapsedMs, opts.photoDurationSec);
      drawRouteOverlay(outCtx, {
        plan, story, stats: hudSnapshots[activeIdx] ?? null, activeIdx, liveDistanceKm, fade,
        aspect, fontPreset: opts.fontPreset ?? "source", fontScale: opts.fontScale ?? 1,
        hudInset: opts.hudInset ?? 16, hudPosition: opts.hudPosition, hudWidthScale: opts.hudWidthScale, photoPosition: opts.photoPosition, photoLeftPosition: opts.photoLeftPosition, photoScale: opts.photoScale, mapStyle, isKo, photo,
        photoImage: photo ? photoImageMap.get(photo.photoId) : undefined,
        photoImages: photoImageMap,
        collagePartIds,
      });
      if (showStatsHud && fade < 0.99) {
        outCtx.save();
        outCtx.globalAlpha = 1 - fade;
        drawStatsHud(outCtx, activeIdx);
        outCtx.restore();
      }
    };

    const drawPolarFade = (ctx: CanvasRenderingContext2D, mapTopY: number, mapBottomY: number, fadeU: number) => {
      const bgRgb = isDark ? "8, 17, 30" : "232, 238, 242";
      const needsTop = mapTopY > -20 || fadeU > 0.01;
      const needsBottom = mapBottomY < logH + 20 || fadeU > 0.01;
      const fadeH = Math.max(54, Math.min(90 * fadeU + 56, logH * 0.24));

      ctx.save();
      if (needsTop) {
        const startY = Math.max(0, mapTopY);
        if (startY > 0) {
          ctx.fillStyle = `rgb(${bgRgb})`;
          ctx.fillRect(0, 0, logW, startY + 2);
        }
        const gTop = ctx.createLinearGradient(0, startY, 0, startY + fadeH);
        gTop.addColorStop(0, `rgba(${bgRgb}, 1)`);
        gTop.addColorStop(0.5, `rgba(${bgRgb}, 0.55)`);
        gTop.addColorStop(1, `rgba(${bgRgb}, 0)`);
        ctx.fillStyle = gTop;
        ctx.fillRect(0, startY, logW, fadeH);
      }
      if (needsBottom) {
        const endY = Math.min(logH, mapBottomY);
        if (endY < logH) {
          ctx.fillStyle = `rgb(${bgRgb})`;
          ctx.fillRect(0, endY - 2, logW, logH - endY + 2);
        }
        const gBot = ctx.createLinearGradient(0, endY, 0, endY - fadeH);
        gBot.addColorStop(0, `rgba(${bgRgb}, 1)`);
        gBot.addColorStop(0.5, `rgba(${bgRgb}, 0.55)`);
        gBot.addColorStop(1, `rgba(${bgRgb}, 0)`);
        ctx.fillStyle = gBot;
        ctx.fillRect(0, endY - fadeH, logW, fadeH);
      }
      ctx.restore();
    };

    const render2DMapContent = (
      ctx: CanvasRenderingContext2D,
      cam: CameraState,
      elapsedMs: number,
      opts?: {
        tiersToUse?: number[];
        getTile?: (z: number, wx: number, y: number) => CorsTileImage | undefined;
        finaleFadeUOverride?: number;
      },
    ): { lastStartedIdx: number; liveDistanceKm: number; finaleFadeU: number } => {
      const worldPx = 256 * Math.pow(2, cam.zoom);
      const centerX = lonToMercX(cam.pacLon) * worldPx;
      const centerY = latToMercY(cam.lat) * worldPx;
      const originX = centerX - logW / 2;
      const originY = centerY - logH / 2;

      const project = (lat: number, pacLon: number): [number, number] => [
        lonToMercX(pacLon) * worldPx - originX,
        latToMercY(lat) * worldPx - originY,
      ];

      // 1. Background & dynamic basemap tiles
      ctx.setTransform(sx, 0, 0, sy, 0, 0);
      ctx.fillStyle = isDark ? "#08111e" : "#e8eef2";
      ctx.fillRect(0, 0, logW, logH);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      const tierList = opts?.tiersToUse ?? activeTiers;
      const maxDrawZ = Math.min(maxNative, Math.round(cam.zoom) + 1);
      const drawTierStack = () => {
        for (const z of tierList) {
          if (z > maxDrawZ) break;
          drawTileLayer(ctx, cam, z, opts?.getTile);
        }
      };
      if (isDark && "filter" in ctx) {
        ctx.save();
        ctx.filter = "brightness(0.50) contrast(1.12) saturate(0.72)";
        drawTierStack();
        ctx.restore();
      } else {
        drawTierStack();
      }

      ctx.fillStyle = isDark
        ? "rgba(5, 11, 22, 0.24)"
        : mapStyle === "satellite"
          ? "rgba(10, 20, 32, 0.10)"
          : "rgba(255, 255, 255, 0.06)";
      ctx.fillRect(0, 0, logW, logH);

      // 2. Routes & destinations up to elapsedMs
      let lastStartedIdx = -1;
      let liveDistanceKm = 0;
      const isFinale = elapsedMs >= plan.introMs + plan.revealMs;

      for (let i = 0; i < plan.timedEvents.length; i++) {
        const te = plan.timedEvents[i];
        if (elapsedMs < te.startMs) break;
        lastStartedIdx = i;

        const done = elapsedMs >= te.endMs;
        const rawU = done ? 1 : (elapsedMs - te.startMs) / Math.max(1, te.endMs - te.startMs);
        const eased = easeEventProgress(te.ev, rawU);

        if (te.ev.kind === "arc" && te.ev.coords.length >= 2) {
          liveDistanceKm += done ? te.ev.distKm : te.ev.distKm * eased;
          const { pts, head } = done
            ? { pts: te.ev.coords, head: te.ev.coords[te.ev.coords.length - 1] }
            : sliceCoordsProgress(te.ev.coords, eased);

          if (pts.length >= 2) {
            ctx.save();
            ctx.beginPath();
            const [x0, y0] = project(pts[0][0], pts[0][1]);
            ctx.moveTo(x0, y0);
            for (let k = 1; k < pts.length; k++) {
              const [xk, yk] = project(pts[k][0], pts[k][1]);
              ctx.lineTo(xk, yk);
            }
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.strokeStyle = te.ev.color;
            ctx.lineWidth = Math.max(0.4, (done ? (isFinale ? 3.2 : 2.8) : 4.2) * lineScale);
            ctx.globalAlpha = done ? (isFinale ? 0.25 : 0.14) : 0.24;
            ctx.stroke();
            ctx.lineWidth = Math.max(0.4, (done ? (isFinale ? 1.3 : 1.05) : 1.65) * lineScale);
            ctx.globalAlpha = done ? (isFinale ? 0.94 : 0.78) : 0.98;
            ctx.stroke();
            if (!done) {
              ctx.strokeStyle = "#ffffff";
              ctx.lineWidth = Math.max(0.4, 0.6 * lineScale);
              ctx.globalAlpha = 0.80;
              ctx.stroke();
            }
            ctx.restore();
          }

          if (done && te.ev.stop && !te.ev.stop.isHomeRegion) {
            const end = te.ev.coords[te.ev.coords.length - 1];
            const [ex, ey] = project(end[0], end[1]);
            ctx.save();
            ctx.fillStyle = te.ev.color;
            ctx.beginPath();
            ctx.arc(ex, ey, Math.max(0.8, (te.ev.stop.isOverseas ? 2.6 : 1.9) * dotScale), 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(255,255,255,0.65)";
            ctx.lineWidth = 0.7;
            ctx.stroke();
            ctx.restore();
          } else if (!done) {
            const [hx, hy] = project(head[0], head[1]);
            ctx.save();
            ctx.fillStyle = te.ev.color;
            ctx.globalAlpha = 0.24;
            ctx.beginPath();
            ctx.arc(hx, hy, Math.max(0.8, (te.ev.isAir ? 5.6 : 4.8) * dotScale), 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.beginPath();
            ctx.arc(hx, hy, Math.max(0.8, (te.ev.isAir ? 2.5 : 2.1) * dotScale), 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.restore();
          }
        } else if (!done) {
          const pt = te.ev.coords[0] ?? [te.ev.to.lat, toPacificLon(te.ev.to.lon)];
          const [px, py] = project(pt[0], pt[1]);
          ctx.save();
          ctx.strokeStyle = te.ev.color;
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = Math.max(0, 1 - rawU);
          ctx.beginPath();
          ctx.arc(px, py, 3 + rawU * 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else if (te.ev.kind === "overseas-stay" && te.ev.stop) {
          const pt = te.ev.coords[0] ?? [te.ev.to.lat, toPacificLon(te.ev.to.lon)];
          const [px, py] = project(pt[0], pt[1]);
          ctx.save();
          ctx.fillStyle = te.ev.color;
          ctx.beginPath();
          ctx.arc(px, py, Math.max(0.8, 3.0 * dotScale), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,0.7)";
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3. Home dot
      if (home) {
        const [hx, hy] = project(home.lat, toPacificLon(home.lon));
        ctx.save();
        ctx.fillStyle = "rgba(254, 240, 138, 0.28)";
        ctx.beginPath();
        ctx.arc(hx, hy, Math.max(0.8, 6.5 * dotScale), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fef08a";
        ctx.beginPath();
        ctx.arc(hx, hy, Math.max(0.8, 3.2 * dotScale), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 1.0;
        ctx.stroke();
        ctx.restore();
      }

      const mapTopY = -originY;
      const mapBottomY = worldPx - originY;
      const finaleStart = plan.introMs + plan.revealMs;
      const finaleFadeU =
        opts?.finaleFadeUOverride ??
        (elapsedMs >= finaleStart ? easeInOutCubic((elapsedMs - finaleStart) / Math.max(1, plan.finaleZoomMs)) : 0);

      drawPolarFade(ctx, mapTopY, mapBottomY, finaleFadeU);
      return { lastStartedIdx, liveDistanceKm, finaleFadeU };
    };

    const drawFrame = (elapsedMs: number) => {
      const cam = sampleCamera(plan, elapsedMs);

      if (useGlobe && globeRenderer && globeStore) {
        const gCam = sampleGlobeCameraFromPlan(plan, elapsedMs, outW, outH, cam);
        const frameData = buildGlobeFrameDataFromPlan(plan, elapsedMs);
        // Wait until the 3D globe finishes zooming out to the overview (~58% of finaleZoomMs),
        // then smoothly dissolve into the 2D flat map at the exact same overview camera so lines never vanish mid-zoom
        const mapBlend =
          gCam.finaleFadeU <= 0.56 ? 0 : easeInOutCubic(Math.min(1, (gCam.finaleFadeU - 0.56) / 0.38));

        if (mapBlend < 0.999) {
          const detailPatch = globeStore.prepareSyncDetailForCamera(
            mapStyle,
            gCam.camLat,
            gCam.camLon,
            gCam.zoom,
            globeDetailCapZ,
          );
          globeRenderer.renderFrame(outCtx, outW, outH, {
            camLat: gCam.camLat,
            camLon: gCam.camLon,
            camD: gCam.camD,
            isDark,
            baseCanvas: globeStore.getBaseCanvas(),
            baseVersion: globeStore.getBaseVersion(),
            detailPatch,
            arcs: frameData.arcs,
            dots: frameData.dots,
            pulses: frameData.pulses,
            home,
            dotScale,
            lineScale,
            logicalWidth: logW,
          });
        }

        if (mapBlend > 0.001) {
          const overviewTiers = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter(z => z <= maxNative);
          const overviewCam: CameraState = {
            lat: plan.overview.lat,
            pacLon: plan.overview.pacLon,
            zoom: plan.overview.zoom,
          };
          const getGlobeTile = (z: number, wx: number, y: number) => globeStore.getCachedTile(mapStyle, z, wx, y);
          if (mapBlend >= 0.999 || !finale2DCtx || !finale2DCanvas) {
            render2DMapContent(outCtx, overviewCam, elapsedMs, {
              tiersToUse: overviewTiers,
              getTile: getGlobeTile,
              finaleFadeUOverride: gCam.finaleFadeU,
            });
          } else {
            render2DMapContent(finale2DCtx, overviewCam, elapsedMs, {
              tiersToUse: overviewTiers,
              getTile: getGlobeTile,
              finaleFadeUOverride: gCam.finaleFadeU,
            });
            outCtx.save();
            outCtx.setTransform(1, 0, 0, 1, 0, 0);
            outCtx.globalAlpha = mapBlend;
            outCtx.drawImage(finale2DCanvas, 0, 0);
            outCtx.restore();
          }
        }

        outCtx.setTransform(sx, 0, 0, sy, 0, 0);
        paintOverlay(frameData.lastStartedIdx, frameData.liveDistanceKm, gCam.finaleFadeU, elapsedMs);
        return;
      }

      const { lastStartedIdx, liveDistanceKm, finaleFadeU } = render2DMapContent(outCtx, cam, elapsedMs);

      paintOverlay(lastStartedIdx, liveDistanceKm, finaleFadeU, elapsedMs);
    };

    onPhase({ phase: "record", progress: 0 });
    const encoded = await encodeCanvasVideo({
      canvas: outCanvas,
      width: outW,
      height: outH,
      totalMs: plan.totalMs,
      fps: 30,
      bitrate: isTouchMobile ? 6_000_000 : 10_000_000,
      drawFrame,
      onProgress: progress => onPhase({ phase: "record", progress }),
      abort,
    });

    if (abort.cancelled || !encoded || !encoded.blob.size) return null;
    const safeTag = labelTag.replace(/[\\/:*?"<>|]/g, "-");
    const filename = `LiferAtlas-${isKo ? "경로" : "routes"}_${safeTag}.${encoded.ext}`;
    return new File([encoded.blob], filename, { type: `video/${encoded.ext}` });
  } finally {
    globeRenderer?.dispose();
    globeStore?.dispose();
    for (const img of tileCache.values()) {
      disposeCorsTile(img);
    }
    tileCache.clear();
    if (finale2DCanvas) {
      finale2DCanvas.width = 0;
      finale2DCanvas.height = 0;
    }
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}
