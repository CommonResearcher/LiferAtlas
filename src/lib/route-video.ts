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
} from "./route-playback";
import {
  buildGlobeFrameDataFromPlan,
  GlobeRenderer,
  GlobeTileStore,
  sampleGlobeCameraFromPlan,
} from "./route-globe";
import {
  encodeCanvasVideo,
  shareFileIfPossible,
  triggerBlobDownload,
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
): Promise<void> {
  const cfg = MAP_STYLES[mapStyle];
  const maxNative = cfg.maxNativeZoom ?? cfg.maxZoom;
  const urls = new Set<string>();

  const addCamAtZoom = (cam: CameraState, z: number) => {
    const cz = Math.max(1, Math.min(maxNative, z));
    const n = Math.pow(2, cz);
    for (const t of visibleTilesForCamera(cam, cz, Math.round(logicalW * 1.16), Math.round(logicalH * 1.16))) {
      const wx = ((t.x % n) + n) % n;
      urls.add(buildTileUrl(cfg, cz, wx, t.y));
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

  // Warm Leaflet's exact tile zoom (round(zoom) and ceil(zoom)) for every scene
  for (const cam of steady) {
    const z0 = Math.round(cam.zoom);
    const z1 = Math.ceil(cam.zoom);
    addCamAtZoom(cam, z0);
    if (z1 !== z0) addCamAtZoom(cam, z1);
  }
  // Base z=2 so wide overview transitions never show blank tiles
  for (let ty = 0; ty < 4; ty++) {
    for (let tx = 0; tx < 4; tx++) {
      urls.add(buildTileUrl(cfg, Math.min(2, maxNative), tx, ty));
    }
  }

  const list = [...urls];
  const total = Math.max(1, list.length);
  let done = 0;
  const tasks = list.map(url => async () => {
    if (abort.cancelled) return;
    try {
      const resp = await fetch(url, { mode: "cors", credentials: "omit", cache: "force-cache" }).catch(() =>
        fetch(url, { mode: "cors", credentials: "omit" }),
      );
      if (resp.ok) {
        await resp.arrayBuffer();
      }
    } catch {
      // Ignore individual prewarm failures
    }
    done++;
    onProgress(Math.round((done / total) * 100));
  });
  await runWithConcurrency(tasks, isTouchMobile ? 6 : 10);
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
export function routeHudBounds(aspect: RouteAspectSpec, inset: number, scale: number, position?: HudPosition) {
  const fontScale = Math.max(0.6, Math.min(2.5, scale * ROUTE_FONT_BASE));
  const left = Math.round(aspect.deadSide + inset);
  const top = Math.round(aspect.deadTop + inset);
  const width = Math.max(180, aspect.logW - left * 2);
  const height = Math.round(16 + 39 * fontScale);
  const custom = aspect.id === "9:16" ? position : undefined;
  return {
    x: custom ? Math.round(Math.max(1, Math.min(aspect.logW - width - 1, custom.x))) : left,
    y: custom ? Math.round(Math.max(16, Math.min(aspect.logH - height - 1, custom.y))) : top,
    width, height, fontScale,
  };
}

// The editor uses a 4:3 placeholder between photo cues.
export function routePhotoBounds(aspect: RouteAspectSpec, hudInset: number, img?: HTMLImageElement, position?: HudPosition) {
  const { logW, logH } = aspect;
  const natW = Math.max(1, img?.naturalWidth || img?.width || 4);
  const natH = Math.max(1, img?.naturalHeight || img?.height || 3);

  const maxW = aspect.id === "16:9" ? Math.min(160, Math.round(logW * 0.26)) : Math.round(logW * 0.34);
  const maxH = aspect.id === "16:9" ? Math.round(logH * 0.38) : Math.round(logH * 0.24);
  const ratio = Math.min(maxW / natW, maxH / natH);
  const drawW = Math.max(1, Math.round(natW * ratio));
  const drawH = Math.max(1, Math.round(natH * ratio));
  const bx = Math.round(aspect.deadSide + hudInset);
  const by = Math.round(logH - aspect.deadBottom - hudInset - drawH);
  const custom = aspect.id === "9:16" ? position : undefined;
  return {
    x: custom ? Math.round(Math.max(1, Math.min(logW - drawW - 1, custom.x))) : bx,
    y: custom ? Math.round(Math.max(16, Math.min(logH - drawH - 1, custom.y))) : by,
    width: drawW, height: drawH,
  };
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
  photoPosition?: HudPosition;
  mapStyle: MapStyleId;
  isKo: boolean;
  photo: ReturnType<typeof sampleRoutePhoto>;
  photoImage?: HTMLImageElement;
}) {
  const { plan, story, stats, activeIdx, liveDistanceKm, fade, aspect, mapStyle, isKo, photo, photoImage } = options;
  const { logW, logH } = aspect;
  const { bodyFont: CANVAS_FONT, displayFont: DISPLAY_FONT } = ROUTE_FONT_PRESETS[options.fontPreset];
  const isDark = Boolean(MAP_STYLES[mapStyle].isDark);
  const events = story.events;
  const hudInset = Math.max(0, Math.min(30, options.hudInset));
  const bounds = routeHudBounds(aspect, hudInset, options.fontScale, options.hudPosition);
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
    const maxRightW = Math.round(boxW * 0.56);

    ctx.font = `400 ${rFont1}px ${CANVAS_FONT}`;
    const rw1 = ctx.measureText(rLine1).width;
    ctx.font = `400 ${rFont2}px ${CANVAS_FONT}`;
    const rw2 = ctx.measureText(rLine2).width;
    const rw3 = ctx.measureText(rLine3).width;
    const rightColW = Math.min(maxRightW, Math.max(rw1, rw2, rw3, 76 * Math.min(1.3, fontScale)));

    const padY = Math.round(8 * fontScale);
    const dividerX = bx + boxW - rightColW - 14;
    const leftMaxW = Math.max(60, dividerX - (bx + 11) - 10);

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
      ctx.fillText(dateText, bx + 11, rowY1, leftMaxW);
      ctx.font = `400 ${lFont2}px ${DISPLAY_FONT}`;
      ctx.fillText(titleText, bx + 11, rowY2, leftMaxW);
      ctx.font = `400 ${lFont3}px ${CANVAS_FONT}`;
      ctx.fillStyle = subColor;
      ctx.fillText(subText, bx + 11, rowY3, leftMaxW);
    } else if (titleText) {
      ctx.font = `400 ${lFont1}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(dateText, bx + 11, by + padY + innerH * 0.3, leftMaxW);
      ctx.font = `400 ${lFont2}px ${DISPLAY_FONT}`;
      ctx.fillText(titleText, bx + 11, by + padY + innerH * 0.72, leftMaxW);
    } else {
      ctx.font = `400 ${lFont1}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(dateText, bx + 11, by + boxH / 2, leftMaxW);
    }

    // Right column: cumulative species / checklists / distance
    ctx.textAlign = "right";
    ctx.font = `400 ${rFont1}px ${CANVAS_FONT}`;
    ctx.fillStyle = mainColor;
    ctx.fillText(rLine1, bx + boxW - 11, rowY1, maxRightW);
    ctx.font = `400 ${rFont2}px ${CANVAS_FONT}`;
    ctx.fillStyle = subColor;
    ctx.fillText(rLine2, bx + boxW - 11, rowY2, maxRightW);
    ctx.fillText(rLine3, bx + boxW - 11, rowY3, maxRightW);
    ctx.restore();
  };

  const drawBottomPhoto = (ctx: CanvasRenderingContext2D) => {
    const active = photo;
    if (!active) return;
    const img = photoImage;
    if (!img) return;
    const { x: bx, y: by, width: drawW, height: drawH } = routePhotoBounds(aspect, hudInset, img, options.photoPosition);
    ctx.save();
    ctx.globalAlpha *= active.opacity;
    drawRoundedRect(ctx, bx, by, drawW, drawH, hudRadius);
    ctx.save();
    ctx.clip();
    ctx.drawImage(img, bx, by, drawW, drawH);
    ctx.restore();
    strokeHudBorder(ctx);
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
  photoPosition?: HudPosition;
  aspectRatio?: RouteAspectId;
  routePhotos?: Record<string, StoredRoutePhoto>;
  viewMode?: "2d" | "globe";
  detailMode?: RouteDetailMode;
  abort: VideoAbortHandle;
  onPhase: (state: { phase: "prep" | "record"; progress: number }) => void;
}): Promise<{ blob: Blob; ext: "mp4" | "webm"; filename: string } | null> {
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

  const plan = buildPlaybackPlan(story, home, durationSec, logW, logH, detailMode);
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

  // Preload all referenced route photo images before encoding frames
  const photoImageMap = new Map<string, HTMLImageElement>();
  const photoDict = opts.routePhotos ?? {};
  const referencedPhotoIds = new Set<string>();
  for (const ev of events) {
    if (ev.activePhoto?.photoId) referencedPhotoIds.add(ev.activePhoto.photoId);
  }
  await Promise.all(
    [...referencedPhotoIds].map(async pid => {
      const stored = photoDict[pid];
      if (!stored?.dataUrl) return;
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("photo load failed"));
          el.src = stored.dataUrl;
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
        hudInset: opts.hudInset ?? 16, hudPosition: opts.hudPosition, photoPosition: opts.photoPosition, mapStyle, isKo, photo,
        photoImage: photo ? photoImageMap.get(photo.photoId) : undefined,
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
    const blobUrl = URL.createObjectURL(encoded.blob);

    if (isTouchMobile) {
      const file = new File([encoded.blob], filename, { type: encoded.blob.type || `video/${encoded.ext}` });
      const shared = await shareFileIfPossible(file, filename);
      if (shared) {
        URL.revokeObjectURL(blobUrl);
        return null;
      }
    }
    triggerBlobDownload(blobUrl, filename);
    return { blob: encoded.blob, ext: encoded.ext, filename };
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
