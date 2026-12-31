import type Leaflet from "leaflet";
import type { Lang } from "./i18n";
import { MAP_STYLES, toPacificLon, type MapStyleId } from "./map-styles";
import { computeCumulativeHudStats, type RouteDetailMode, type RoutePoint, type RouteStory } from "./route-engine";
import {
  buildPlaybackPlan,
  easeInOutCubic,
  easeOutCubic,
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

const CANVAS_FONT =
  "'Source Sans 3', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', sans-serif";

const LOG_W = 360;
const LOG_H = 640;

async function loadCorsTile(url: string, retries = 2): Promise<HTMLImageElement | null> {
  const attemptLoad = () =>
    new Promise<HTMLImageElement | null>(resolve => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (typeof img.decode === "function") {
          img
            .decode()
            .then(() => resolve(img))
            .catch(() => resolve(img));
        } else {
          resolve(img);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });

  for (let attempt = 0; attempt <= retries; attempt++) {
    const img = await attemptLoad();
    if (img) return img;
    if (attempt < retries) {
      await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  return null;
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

function pickTierZoom(camZoom: number, tiers: number[]): number {
  let best = tiers[0];
  for (const t of tiers) {
    if (t <= Math.ceil(camZoom)) best = t;
  }
  return best;
}

function visibleTilesForCamera(cam: CameraState, tierZ: number): { z: number; x: number; y: number }[] {
  const nTiles = Math.pow(2, tierZ);
  const worldPx = 256 * Math.pow(2, cam.zoom);
  const centerX = lonToMercX(cam.pacLon) * worldPx;
  const centerY = latToMercY(cam.lat) * worldPx;
  const halfW = LOG_W / 2;
  const halfH = LOG_H / 2;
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
  fontScale?: number;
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
  const dotScale = Math.max(0.4, Math.min(2.2, opts.dotScale ?? 1));
  const lineScale = Math.max(0.4, Math.min(2.5, opts.lineScale ?? 1));
  const fontScale = Math.max(1, Math.min(2, opts.fontScale ?? 1));
  const isKo = lang === "ko";
  const events = story.events;
  if (!events.length) return null;

  // Exact 9:16 smartphone dimensions (multiples of 16)
  const outW = isTouchMobile ? 720 : 1008;
  const outH = isTouchMobile ? 1280 : 1792;
  const sx = outW / LOG_W;
  const sy = outH / LOG_H;

  const plan = buildPlaybackPlan(story, home, durationSec, LOG_W, LOG_H, detailMode);
  const cfg = MAP_STYLES[mapStyle];
  const isDark = Boolean(cfg.isDark);
  const useGlobe = viewMode === "globe";
  const tileCache = new Map<string, HTMLImageElement>();
  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return null;

  const globeRenderer = useGlobe ? new GlobeRenderer() : null;
  const globeStore = useGlobe ? new GlobeTileStore() : null;
  let globeDetailCapZ = 8;

  const maxNative = cfg.maxNativeZoom ?? cfg.maxZoom;
  const rawTiers = [2, 4, 6, 8, 10];
  const tiers = [...new Set(rawTiers.map(z => Math.max(1, Math.min(maxNative, z))))].sort((a, b) => a - b);
  let activeTiers = tiers;

  try {
    onPhase({ phase: "prep", progress: 0 });
    if (useGlobe && globeStore) {
      globeDetailCapZ = await globeStore.preloadForPlan(mapStyle, plan, abort, progress => {
        onPhase({ phase: "prep", progress });
      });
      if (abort.cancelled) return null;
    } else {
      const collectTilesForTiers = (candidateTiers: number[]) => {
        const needed = new Map<string, { z: number; x: number; y: number }>();
        const baseZ = candidateTiers[0];
        const nBase = Math.pow(2, baseZ);
        for (let ty = 0; ty < nBase; ty++) {
          for (let tx = 0; tx < nBase; tx++) {
            needed.set(`${baseZ}/${tx}/${ty}`, { z: baseZ, x: tx, y: ty });
          }
        }
        const addCamTiles = (cam: CameraState) => {
          const tZ = pickTierZoom(cam.zoom, candidateTiers);
          for (const z of candidateTiers) {
            if (z <= baseZ || z > tZ) continue;
            const n = Math.pow(2, z);
            for (const tile of visibleTilesForCamera(cam, z)) {
              const wx = ((tile.x % n) + n) % n;
              const key = `${z}/${wx}/${tile.y}`;
              if (!needed.has(key)) needed.set(key, { z, x: wx, y: tile.y });
            }
          }
        };
        // Scan every frame sample so fast scene transitions never miss tiles
        for (let i = 0; i < plan.samples.length; i++) addCamTiles(plan.samples[i]);
        addCamTiles(plan.overview);
        return needed;
      };

      let finalTiles = collectTilesForTiers(activeTiers);
      if (finalTiles.size > 420) {
        const cap8 = tiers.filter(z => z <= 8);
        if (cap8.length) {
          activeTiers = cap8;
          finalTiles = collectTilesForTiers(activeTiers);
        }
      }
      if (finalTiles.size > 420) {
        const cap6 = tiers.filter(z => z <= 6);
        if (cap6.length) {
          activeTiers = cap6;
          finalTiles = collectTilesForTiers(activeTiers);
        }
      }

      const tileEntries = [...finalTiles.entries()];
      let loaded = 0;
      const totalTiles = Math.max(1, tileEntries.length);

      const tasks = tileEntries.map(([key, t]) => async () => {
        if (abort.cancelled) return;
        const url = buildTileUrl(cfg, t.z, t.x, t.y);
        const fallbackUrl = buildTileUrl(MAP_STYLES.blank, Math.min(t.z, MAP_STYLES.blank.maxZoom), t.x, t.y);
        const img = (await loadCorsTile(url)) ?? (mapStyle !== "blank" ? await loadCorsTile(fallbackUrl) : null);
        if (img) tileCache.set(key, img);
        loaded++;
        onPhase({ phase: "prep", progress: Math.round((loaded / totalTiles) * 100) });
      });
      await runWithConcurrency(tasks, 10);
      if (abort.cancelled) return null;
    }

    // Pre-cache cumulative HUD snapshots (kept ready even when showStatsHud === false)
    const hudSnapshots = events.map((_, idx) => computeCumulativeHudStats(events, idx, lang));

    const drawTileLayer = (ctx: CanvasRenderingContext2D, cam: CameraState, tierZ: number) => {
      const nTiles = Math.pow(2, tierZ);
      const worldPx = 256 * Math.pow(2, cam.zoom);
      const centerX = lonToMercX(cam.pacLon) * worldPx;
      const centerY = latToMercY(cam.lat) * worldPx;
      const tileCss = 256 * Math.pow(2, cam.zoom - tierZ);
      const originX = centerX - LOG_W / 2;
      const originY = centerY - LOG_H / 2;

      const tiles = visibleTilesForCamera(cam, tierZ);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      for (const tile of tiles) {
        const wx = ((tile.x % nTiles) + nTiles) % nTiles;
        const img = tileCache.get(`${tierZ}/${wx}/${tile.y}`);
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
        lines.push({ text: isKo ? `한국 ${krTotal.toLocaleString()}종` : `Korea ${krTotal.toLocaleString()}`, bold: true, accent: "#0f766e" });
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
      const bx = LOG_W - boxW - 10;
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

    const drawBottomHud = (ctx: CanvasRenderingContext2D, activeIdx: number, liveDistanceKm: number) => {
      const te = activeIdx >= 0 ? plan.timedEvents[activeIdx] : null;
      const stats = activeIdx >= 0 ? hudSnapshots[activeIdx] : null;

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
        ? displayStop.isOverseas && displayStop.label !== displayStop.countryLabel
          ? `${displayStop.countryLabel} · ${displayStop.label}`
          : displayStop.label
        : "";
      const osSp = te?.ev.overseasTripSpecies ?? displayStop?.speciesCount ?? 0;
      const osChk = te?.ev.overseasTripChecklists ?? displayStop?.checklistCount ?? 0;
      const subText =
        displayStop && displayStop.isOverseas
          ? isKo
            ? `${osSp.toLocaleString()}종 · 체크리스트 ${osChk.toLocaleString()}개`
            : `${osSp.toLocaleString()} sp. · ${osChk.toLocaleString()} lists`
          : "";

      const spCount = stats?.totalSpecies ?? 0;
      const chkCount = stats?.totalChecklists ?? 0;
      const rLine1 = isKo ? `${spCount.toLocaleString()}종` : `${spCount.toLocaleString()} sp.`;
      const rLine2 = isKo ? `체크리스트 ${chkCount.toLocaleString()}개` : `${chkCount.toLocaleString()} lists`;
      const rLine3 = `${Math.round(liveDistanceKm).toLocaleString("en-US")} km`;

      const mainColor = isDark ? "#f8fafc" : "#1e293b";
      const subColor = isDark ? "rgba(248, 250, 252, 0.78)" : "rgba(30, 41, 59, 0.76)";
      const dividerColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";

      const lFont1 = 11 * fontScale;
      const lFont2 = 10 * fontScale;
      const lFont3 = 8.5 * fontScale;
      const rFont1 = 11.5 * fontScale;
      const rFont2 = 9.5 * fontScale;
      const wmFont = 9 * Math.min(1.4, fontScale);

      ctx.save();
      const bx = 10;
      const boxW = LOG_W - 20;
      const maxRightW = Math.round(boxW * 0.56);

      ctx.font = `500 ${rFont1}px ${CANVAS_FONT}`;
      const rw1 = ctx.measureText(rLine1).width;
      ctx.font = `400 ${rFont2}px ${CANVAS_FONT}`;
      const rw2 = ctx.measureText(rLine2).width;
      const rw3 = ctx.measureText(rLine3).width;
      const rightColW = Math.min(maxRightW, Math.max(rw1, rw2, rw3, 76 * Math.min(1.3, fontScale)));

      const padY = Math.round(7 * fontScale);
      const boxH = Math.round(14 + 38 * fontScale);
      const by = LOG_H - boxH - (18 + Math.round(6 * fontScale));
      const dividerX = bx + boxW - rightColW - 14;
      const leftMaxW = Math.max(60, dividerX - (bx + 10) - 10);

      // Single sharp square bottom bar (no border-radius)
      ctx.fillStyle = isDark ? "rgba(8, 15, 26, 0.74)" : "rgba(255, 255, 255, 0.88)";
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(15, 23, 42, 0.16)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, boxW, boxH);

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

      // Left column: date + location + optional overseas trip species/checklists
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      if (subText) {
        ctx.font = `500 ${lFont1}px ${CANVAS_FONT}`;
        ctx.fillStyle = mainColor;
        ctx.fillText(dateText, bx + 10, rowY1, leftMaxW);
        ctx.font = `400 ${lFont2}px ${CANVAS_FONT}`;
        ctx.fillText(titleText, bx + 10, rowY2, leftMaxW);
        ctx.font = `400 ${lFont3}px ${CANVAS_FONT}`;
        ctx.fillStyle = subColor;
        ctx.fillText(subText, bx + 10, rowY3, leftMaxW);
      } else if (titleText) {
        ctx.font = `500 ${lFont1}px ${CANVAS_FONT}`;
        ctx.fillStyle = mainColor;
        ctx.fillText(dateText, bx + 10, by + padY + innerH * 0.3, leftMaxW);
        ctx.font = `400 ${lFont2}px ${CANVAS_FONT}`;
        ctx.fillText(titleText, bx + 10, by + padY + innerH * 0.72, leftMaxW);
      } else {
        ctx.font = `500 ${lFont1}px ${CANVAS_FONT}`;
        ctx.fillStyle = mainColor;
        ctx.fillText(dateText, bx + 10, by + boxH / 2, leftMaxW);
      }

      // Right column: cumulative species / checklists / distance
      ctx.textAlign = "right";
      ctx.font = `500 ${rFont1}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(rLine1, bx + boxW - 10, rowY1, maxRightW);
      ctx.font = `400 ${rFont2}px ${CANVAS_FONT}`;
      ctx.fillStyle = subColor;
      ctx.fillText(rLine2, bx + boxW - 10, rowY2, maxRightW);
      ctx.fillText(rLine3, bx + boxW - 10, rowY3, maxRightW);

      // Watermark right below bottom HUD
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.font = `400 ${wmFont}px ${CANVAS_FONT}`;
      ctx.fillStyle = isDark || mapStyle === "satellite" ? "rgba(248,250,252,0.68)" : "rgba(30,41,59,0.56)";
      ctx.fillText("LiferAtlas", LOG_W - 10, LOG_H - 7);
      ctx.restore();
    };

    const drawPolarFade = (ctx: CanvasRenderingContext2D, mapTopY: number, mapBottomY: number, fadeU: number) => {
      const bgRgb = isDark ? "8, 17, 30" : "232, 238, 242";
      const needsTop = mapTopY > -20 || fadeU > 0.01;
      const needsBottom = mapBottomY < LOG_H + 20 || fadeU > 0.01;
      const fadeH = Math.max(76, 90 * fadeU + 56);

      ctx.save();
      if (needsTop) {
        const startY = Math.max(0, mapTopY);
        if (startY > 0) {
          ctx.fillStyle = `rgb(${bgRgb})`;
          ctx.fillRect(0, 0, LOG_W, startY + 2);
        }
        const gTop = ctx.createLinearGradient(0, startY, 0, startY + fadeH);
        gTop.addColorStop(0, `rgba(${bgRgb}, 1)`);
        gTop.addColorStop(0.5, `rgba(${bgRgb}, 0.55)`);
        gTop.addColorStop(1, `rgba(${bgRgb}, 0)`);
        ctx.fillStyle = gTop;
        ctx.fillRect(0, startY, LOG_W, fadeH);
      }
      if (needsBottom) {
        const endY = Math.min(LOG_H, mapBottomY);
        if (endY < LOG_H) {
          ctx.fillStyle = `rgb(${bgRgb})`;
          ctx.fillRect(0, endY - 2, LOG_W, LOG_H - endY + 2);
        }
        const gBot = ctx.createLinearGradient(0, endY, 0, endY - fadeH);
        gBot.addColorStop(0, `rgba(${bgRgb}, 1)`);
        gBot.addColorStop(0.5, `rgba(${bgRgb}, 0.55)`);
        gBot.addColorStop(1, `rgba(${bgRgb}, 0)`);
        ctx.fillStyle = gBot;
        ctx.fillRect(0, endY - fadeH, LOG_W, fadeH);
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
      const finalStats = hudSnapshots[hudSnapshots.length - 1];
      const summaryLine = finalStats
        ? isKo
          ? `${finalStats.totalSpecies.toLocaleString()}종  ·  체크리스트 ${finalStats.totalChecklists.toLocaleString()}개  ·  ${Math.round(totalDistanceKm).toLocaleString("en-US")} km`
          : `${finalStats.totalSpecies.toLocaleString()} sp.  ·  ${finalStats.totalChecklists.toLocaleString()} lists  ·  ${Math.round(totalDistanceKm).toLocaleString("en-US")} km`
        : "";

      const mainColor = isDark ? "#f8fafc" : "#1e293b";
      const subColor = isDark ? "rgba(248, 250, 252, 0.74)" : "rgba(30, 41, 59, 0.72)";

      ctx.save();
      ctx.globalAlpha = fadeU;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Top letterbox title (year only)
      ctx.font = `500 ${20 * fontScale}px ${CANVAS_FONT}`;
      ctx.fillStyle = mainColor;
      ctx.fillText(yearTitle, LOG_W / 2, Math.round(44 + 16 * fontScale));

      // Bottom letterbox summary
      const summaryY = LOG_H - Math.round(46 + 18 * fontScale);
      if (summaryLine) {
        ctx.font = `400 ${11 * fontScale}px ${CANVAS_FONT}`;
        ctx.fillStyle = mainColor;
        ctx.fillText(summaryLine, LOG_W / 2, summaryY, LOG_W - 24);
      }
      ctx.font = `400 ${9.5 * Math.min(1.6, fontScale)}px ${CANVAS_FONT}`;
      ctx.fillStyle = subColor;
      ctx.fillText("LiferAtlas", LOG_W / 2, Math.min(LOG_H - 18, summaryY + Math.round(14 * fontScale + 8)));
      ctx.restore();
    };

    const drawFrame = (elapsedMs: number) => {
      const cam = sampleCamera(plan, elapsedMs);

      if (useGlobe && globeRenderer && globeStore) {
        const gCam = sampleGlobeCameraFromPlan(plan, elapsedMs, outW, outH, cam);
        const frameData = buildGlobeFrameDataFromPlan(plan, elapsedMs);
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
          logicalWidth: LOG_W,
        });

        outCtx.setTransform(sx, 0, 0, sy, 0, 0);
        if (gCam.finaleFadeU < 0.99) {
          outCtx.save();
          outCtx.globalAlpha = 1 - gCam.finaleFadeU;
          drawBottomHud(outCtx, frameData.lastStartedIdx, frameData.liveDistanceKm);
          if (showStatsHud) drawStatsHud(outCtx, frameData.lastStartedIdx);
          outCtx.restore();
        }
        if (gCam.finaleFadeU > 0.01) {
          drawFinaleLetterbox(outCtx, gCam.finaleFadeU, frameData.liveDistanceKm);
        }
        return;
      }

      const worldPx = 256 * Math.pow(2, cam.zoom);
      const centerX = lonToMercX(cam.pacLon) * worldPx;
      const centerY = latToMercY(cam.lat) * worldPx;
      const originX = centerX - LOG_W / 2;
      const originY = centerY - LOG_H / 2;

      const project = (lat: number, pacLon: number): [number, number] => [
        lonToMercX(pacLon) * worldPx - originX,
        latToMercY(lat) * worldPx - originY,
      ];

      // 1. Background & dynamic basemap tiles
      outCtx.setTransform(sx, 0, 0, sy, 0, 0);
      outCtx.fillStyle = isDark ? "#08111e" : "#e8eef2";
      outCtx.fillRect(0, 0, LOG_W, LOG_H);

      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = "high";
      const targetTier = pickTierZoom(cam.zoom, activeTiers);
      const drawTierStack = () => {
        for (const z of activeTiers) {
          if (z > targetTier) break;
          drawTileLayer(outCtx, cam, z);
        }
      };
      if (isDark && "filter" in outCtx) {
        outCtx.save();
        outCtx.filter = "brightness(0.50) contrast(1.12) saturate(0.72)";
        drawTierStack();
        outCtx.restore();
      } else {
        drawTierStack();
      }

      outCtx.fillStyle = isDark
        ? "rgba(5, 11, 22, 0.24)"
        : mapStyle === "satellite"
          ? "rgba(10, 20, 32, 0.10)"
          : "rgba(255, 255, 255, 0.06)";
      outCtx.fillRect(0, 0, LOG_W, LOG_H);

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
        const eased = easeOutCubic(rawU);

        if (te.ev.kind === "arc" && te.ev.coords.length >= 2) {
          liveDistanceKm += done ? te.ev.distKm : te.ev.distKm * eased;
          const { pts, head } = done
            ? { pts: te.ev.coords, head: te.ev.coords[te.ev.coords.length - 1] }
            : sliceCoordsProgress(te.ev.coords, eased);

          if (pts.length >= 2) {
            outCtx.save();
            outCtx.beginPath();
            const [x0, y0] = project(pts[0][0], pts[0][1]);
            outCtx.moveTo(x0, y0);
            for (let k = 1; k < pts.length; k++) {
              const [xk, yk] = project(pts[k][0], pts[k][1]);
              outCtx.lineTo(xk, yk);
            }
            outCtx.lineCap = "round";
            outCtx.lineJoin = "round";
            // Outer glow pass (subtle thin halo)
            outCtx.strokeStyle = te.ev.color;
            outCtx.lineWidth = Math.max(0.4, (done ? 2.8 : 4.2) * lineScale);
            outCtx.globalAlpha = done ? (isFinale ? 0.18 : 0.14) : 0.24;
            outCtx.stroke();
            // Bright crisp core pass
            outCtx.lineWidth = Math.max(0.4, (done ? (isFinale ? 1.15 : 1.05) : 1.65) * lineScale);
            outCtx.globalAlpha = done ? (isFinale ? 0.88 : 0.78) : 0.98;
            outCtx.stroke();
            // Crisp white highlight for active arc
            if (!done) {
              outCtx.strokeStyle = "#ffffff";
              outCtx.lineWidth = Math.max(0.4, 0.6 * lineScale);
              outCtx.globalAlpha = 0.80;
              outCtx.stroke();
            }
            outCtx.restore();
          }

          if (done && te.ev.stop && !te.ev.stop.isSeoul) {
            const end = te.ev.coords[te.ev.coords.length - 1];
            const [ex, ey] = project(end[0], end[1]);
            outCtx.save();
            outCtx.fillStyle = te.ev.color;
            outCtx.beginPath();
            outCtx.arc(ex, ey, Math.max(0.8, (te.ev.stop.isOverseas ? 2.6 : 1.9) * dotScale), 0, Math.PI * 2);
            outCtx.fill();
            outCtx.strokeStyle = "rgba(255,255,255,0.65)";
            outCtx.lineWidth = 0.7;
            outCtx.stroke();
            outCtx.restore();
          } else if (!done) {
            const [hx, hy] = project(head[0], head[1]);
            outCtx.save();
            outCtx.fillStyle = te.ev.color;
            outCtx.globalAlpha = 0.24;
            outCtx.beginPath();
            outCtx.arc(hx, hy, Math.max(0.8, (te.ev.isAir ? 5.6 : 4.8) * dotScale), 0, Math.PI * 2);
            outCtx.fill();
            outCtx.globalAlpha = 1;
            outCtx.beginPath();
            outCtx.arc(hx, hy, Math.max(0.8, (te.ev.isAir ? 2.5 : 2.1) * dotScale), 0, Math.PI * 2);
            outCtx.fill();
            outCtx.strokeStyle = "#ffffff";
            outCtx.lineWidth = 0.9;
            outCtx.stroke();
            outCtx.restore();
          }
        } else if (!done) {
          const pt = te.ev.coords[0] ?? [te.ev.to.lat, toPacificLon(te.ev.to.lon)];
          const [px, py] = project(pt[0], pt[1]);
          outCtx.save();
          outCtx.strokeStyle = te.ev.color;
          outCtx.lineWidth = 1.4;
          outCtx.globalAlpha = Math.max(0, 1 - rawU);
          outCtx.beginPath();
          outCtx.arc(px, py, 3 + rawU * 14, 0, Math.PI * 2);
          outCtx.stroke();
          outCtx.restore();
        } else if (te.ev.kind === "overseas-stay" && te.ev.stop) {
          const pt = te.ev.coords[0] ?? [te.ev.to.lat, toPacificLon(te.ev.to.lon)];
          const [px, py] = project(pt[0], pt[1]);
          outCtx.save();
          outCtx.fillStyle = te.ev.color;
          outCtx.beginPath();
          outCtx.arc(px, py, Math.max(0.8, 3.0 * dotScale), 0, Math.PI * 2);
          outCtx.fill();
          outCtx.strokeStyle = "rgba(255,255,255,0.7)";
          outCtx.lineWidth = 0.9;
          outCtx.stroke();
          outCtx.restore();
        }
      }

      // 3. Home dot (same small minimal dot style as region dots)
      if (home) {
        const [hx, hy] = project(home.lat, toPacificLon(home.lon));
        outCtx.save();
        outCtx.fillStyle = "rgba(254, 240, 138, 0.28)";
        outCtx.beginPath();
        outCtx.arc(hx, hy, Math.max(0.8, 6.5 * dotScale), 0, Math.PI * 2);
        outCtx.fill();
        outCtx.fillStyle = "#fef08a";
        outCtx.beginPath();
        outCtx.arc(hx, hy, Math.max(0.8, 3.2 * dotScale), 0, Math.PI * 2);
        outCtx.fill();
        outCtx.strokeStyle = "rgba(255,255,255,0.85)";
        outCtx.lineWidth = 1.0;
        outCtx.stroke();
        outCtx.restore();
      }

      // 4. Soft polar edge fade & HUD overlays (fade corner HUDs out into letterbox poster during finale)
      const mapTopY = -originY;
      const mapBottomY = worldPx - originY;
      const finaleStart = plan.introMs + plan.revealMs;
      const finaleFadeU =
        elapsedMs >= finaleStart ? easeInOutCubic((elapsedMs - finaleStart) / Math.max(1, plan.finaleZoomMs)) : 0;

      drawPolarFade(outCtx, mapTopY, mapBottomY, finaleFadeU);

      if (finaleFadeU < 0.99) {
        outCtx.save();
        outCtx.globalAlpha = 1 - finaleFadeU;
        drawBottomHud(outCtx, lastStartedIdx, liveDistanceKm);
        if (showStatsHud) drawStatsHud(outCtx, lastStartedIdx);
        outCtx.restore();
      }
      if (finaleFadeU > 0.01) {
        drawFinaleLetterbox(outCtx, finaleFadeU, liveDistanceKm);
      }
    };

    onPhase({ phase: "record", progress: 0 });
    const encoded = await encodeCanvasVideo({
      canvas: outCanvas,
      width: outW,
      height: outH,
      totalMs: plan.totalMs,
      fps: 30,
      bitrate: isTouchMobile ? 4_500_000 : 6_000_000,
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
      img.src = "";
    }
    tileCache.clear();
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}
