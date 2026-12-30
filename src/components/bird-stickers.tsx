import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bird, Download, Film, Share2, Shuffle, Square, X } from "lucide-react";

const POSTER_FONT = "'Source Sans 3', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', sans-serif";
import { useBirdPreview } from "./bird-preview";
import {
  getCachedSizeDict,
  loadSizeDict,
  medianSizeCm,
  sizeExponent,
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
import { GuideSettingsIcon } from "./species-detail-parts";
import { VideoDurationDialog } from "./video-duration-dialog";
import { useLang } from "../lib/i18n";

export type StickerSpecies = {
  key?: string;
  name: string;
  code?: string;
  english?: string;
  scientific?: string;
  sizeCm?: number;
  url?: string;
  spotsLabel: string;
};

export type StickerDict = {
  cdn: string;
  raw: string;
  dirs: string[];
  byCode: Record<string, [number, string]>;
};

type PackedSticker = {
  species: StickerSpecies;
  cdnUrl: string;
  rawUrl: string;
  x: number;
  y: number;
  size: number;
  rotate: number;
};

type AlphaMask = {
  grid: number;
  cells: Uint8Array;
};

type PosterRatioId = "9:16" | "3:4" | "1:1" | "4:3" | "16:9";
type PosterSizePlacement = "default" | "center" | "edge";

const POSTER_SIZE_PLACEMENTS: { id: PosterSizePlacement; labelKo: string; labelEn: string }[] = [
  { id: "default", labelKo: "고르게", labelEn: "Even" },
  { id: "center", labelKo: "가운데", labelEn: "Center" },
  { id: "edge", labelKo: "가장자리", labelEn: "Edge" },
];

type PosterDims = {
  labelKo: string;
  labelEn: string;
  width: number;
  height: number;
  maxPreviewWidth: number;
  fileTag: string;
};

// All dimensions are multiples of CELL (3) and scale 2x to crisp standard PNG resolutions.
const POSTER_RATIOS: Record<PosterRatioId, PosterDims> = {
  "9:16": { labelKo: "9:16 (스마트폰)", labelEn: "9:16 (Phone)", width: 540, height: 960, maxPreviewWidth: 420, fileTag: "9x16" },
  "3:4": { labelKo: "3:4 (세로)", labelEn: "3:4 (Portrait)", width: 576, height: 768, maxPreviewWidth: 480, fileTag: "3x4" },
  "1:1": { labelKo: "1:1 (정사각형)", labelEn: "1:1 (Square)", width: 720, height: 720, maxPreviewWidth: 560, fileTag: "1x1" },
  "4:3": { labelKo: "4:3 (가로)", labelEn: "4:3 (Landscape)", width: 768, height: 576, maxPreviewWidth: 680, fileTag: "4x3" },
  "16:9": { labelKo: "16:9 (와이드)", labelEn: "16:9 (Wide)", width: 960, height: 540, maxPreviewWidth: 780, fileTag: "16x9" },
};

const MASK_RES = 28;
const alphaMaskCache = new Map<string, AlphaMask>();
let sharedMaskCanvas: HTMLCanvasElement | null = null;
let sharedMaskCtx: CanvasRenderingContext2D | null = null;

function extractAlphaMask(img: HTMLImageElement): AlphaMask | null {
  try {
    if (!sharedMaskCanvas) {
      sharedMaskCanvas = document.createElement("canvas");
      sharedMaskCanvas.width = MASK_RES;
      sharedMaskCanvas.height = MASK_RES;
      sharedMaskCtx = sharedMaskCanvas.getContext("2d", { willReadFrequently: true });
    }
    const ctx = sharedMaskCtx;
    if (!ctx) return null;
    ctx.clearRect(0, 0, MASK_RES, MASK_RES);
    const fit = containRect(img.naturalWidth, img.naturalHeight, MASK_RES);
    ctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
    const data = ctx.getImageData(0, 0, MASK_RES, MASK_RES).data;

    const raw = new Uint8Array(MASK_RES * MASK_RES);
    let any = false;
    for (let i = 0; i < MASK_RES * MASK_RES; i++) {
      if (data[i * 4 + 3] > 20) {
        raw[i] = 1;
        any = true;
      }
    }
    if (!any) return null;

    const dilated = new Uint8Array(MASK_RES * MASK_RES);
    for (let y = 0; y < MASK_RES; y++) {
      for (let x = 0; x < MASK_RES; x++) {
        if (!raw[y * MASK_RES + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= MASK_RES) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < MASK_RES) dilated[ny * MASK_RES + nx] = 1;
          }
        }
      }
    }
    return { grid: MASK_RES, cells: dilated };
  } catch {
    return null;
  }
}

const FALLBACK_MASK: AlphaMask = (() => {
  const cells = new Uint8Array(MASK_RES * MASK_RES);
  const c = (MASK_RES - 1) / 2;
  const r2 = (MASK_RES * 0.48) ** 2;
  for (let y = 0; y < MASK_RES; y++) {
    for (let x = 0; x < MASK_RES; x++) {
      if ((x - c) ** 2 + (y - c) ** 2 <= r2) cells[y * MASK_RES + x] = 1;
    }
  }
  return { grid: MASK_RES, cells };
})();

function hashString(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const PAD = 16;
const CELL = 3;

type GridSpec = {
  width: number;
  height: number;
  gridW: number;
  gridH: number;
  stickerTop: number;
  stickerBottom: number;
  centerX: number;
  centerY: number;
  minGX: number;
  maxGX: number;
  minGY: number;
  maxGY: number;
  centerGX: number;
  centerGY: number;
  candX: number[];
  candY: number[];
  candCenter: Float32Array;
  candEdge: Float32Array;
};

const gridSpecCache = new Map<string, GridSpec>();

function getGridSpec(width: number, height: number): GridSpec {
  const cacheKey = `${width}x${height}`;
  const hit = gridSpecCache.get(cacheKey);
  if (hit) return hit;

  const gridW = Math.round(width / CELL);
  const gridH = Math.round(height / CELL);
  const stickerTop = PAD;
  const stickerBottom = height - PAD;
  const centerX = width / 2;
  const centerY = Math.round((stickerTop + stickerBottom) / 2);
  const minGX = Math.ceil(PAD / CELL);
  const maxGX = Math.floor((width - PAD) / CELL);
  const minGY = Math.ceil(stickerTop / CELL);
  const maxGY = Math.floor(stickerBottom / CELL);
  const centerGX = Math.round(centerX / CELL);
  const centerGY = Math.round(centerY / CELL);

  const halfW = Math.max(1, (maxGX - minGX) / 2);
  const halfH = Math.max(1, (maxGY - minGY) / 2);
  const scaleRef = (halfW + halfH) / 2;

  const candX: number[] = [];
  const candY: number[] = [];
  for (let gy = minGY + 2; gy <= maxGY - 2; gy += 3) {
    for (let gx = minGX + 2; gx <= maxGX - 2; gx += 3) {
      candX.push(gx);
      candY.push(gy);
    }
  }

  const candCenter = new Float32Array(candX.length);
  const candEdge = new Float32Array(candX.length);
  for (let i = 0; i < candX.length; i++) {
    const nx = (candX[i] - centerGX) / halfW;
    const ny = (candY[i] - centerGY) / halfH;
    candCenter[i] = scaleRef * Math.sqrt(nx * nx + ny * ny);
    const boxR = Math.max(Math.abs(nx), Math.abs(ny));
    candEdge[i] = scaleRef * Math.max(0, 1 - boxR);
  }

  const spec: GridSpec = {
    width,
    height,
    gridW,
    gridH,
    stickerTop,
    stickerBottom,
    centerX,
    centerY,
    minGX,
    maxGX,
    minGY,
    maxGY,
    centerGX,
    centerGY,
    candX,
    candY,
    candCenter,
    candEdge,
  };
  gridSpecCache.set(cacheKey, spec);
  return spec;
}

function stickerOffsets(maskKey: string, size: number, rotate: number): number[] {
  const mask = alphaMaskCache.get(maskKey) ?? FALLBACK_MASK;
  const halfSpan = size / (2 * CELL);
  const rad = (rotate * Math.PI) / 180;
  const cosR = Math.cos(-rad);
  const sinR = Math.sin(-rad);
  const offsets: number[] = [];
  const lim = Math.ceil(halfSpan) + 1;
  for (let cy = -lim; cy <= lim; cy++) {
    for (let cx = -lim; cx <= lim; cx++) {
      const px = cx * CELL;
      const py = cy * CELL;
      const rx = px * cosR - py * sinR;
      const ry = px * sinR + py * cosR;
      const u = Math.floor((rx / size + 0.5) * mask.grid);
      const v = Math.floor((ry / size + 0.5) * mask.grid);
      if (u >= 0 && u < mask.grid && v >= 0 && v < mask.grid && mask.cells[v * mask.grid + u]) {
        offsets.push(cx, cy);
      }
    }
  }
  return offsets;
}

function holeDims(spec: GridSpec, totalCount: number) {
  const compact = spec.height < 600 || totalCount > 60;
  return {
    holeHalfW: compact ? 98 : 108,
    holeHalfH: compact ? 64 : 76,
  };
}

function stampCenterHole(occ: Uint8Array, spec: GridSpec, totalCount: number) {
  const { holeHalfW, holeHalfH } = holeDims(spec, totalCount);
  const hgx0 = Math.max(0, Math.floor((spec.centerX - holeHalfW) / CELL));
  const hgx1 = Math.min(spec.gridW - 1, Math.ceil((spec.centerX + holeHalfW) / CELL));
  const hgy0 = Math.max(0, Math.floor((spec.centerY - holeHalfH) / CELL));
  const hgy1 = Math.min(spec.gridH - 1, Math.ceil((spec.centerY + holeHalfH) / CELL));
  const cornerR = 18 / CELL;
  for (let gy = hgy0; gy <= hgy1; gy++) {
    for (let gx = hgx0; gx <= hgx1; gx++) {
      const rx = Math.max(0, Math.abs(gx - spec.centerGX) - (holeHalfW / CELL - cornerR));
      const ry = Math.max(0, Math.abs(gy - spec.centerGY) - (holeHalfH / CELL - cornerR));
      if (rx * rx + ry * ry <= cornerR * cornerR) {
        occ[gy * spec.gridW + gx] = 1;
      }
    }
  }
}

function collidesAt(
  occ: Uint8Array,
  spec: GridSpec,
  gx: number,
  gy: number,
  offsets: number[],
  allowOutside = false,
): boolean {
  for (let k = 0; k < offsets.length; k += 2) {
    const tx = gx + offsets[k];
    const ty = gy + offsets[k + 1];
    if (tx < spec.minGX || tx > spec.maxGX || ty < spec.minGY || ty > spec.maxGY) {
      if (!allowOutside) return true;
      continue;
    }
    if (occ[ty * spec.gridW + tx]) return true;
  }
  return false;
}

function stampOffsets(occ: Uint8Array, spec: GridSpec, gx: number, gy: number, offsets: number[]) {
  for (let k = 0; k < offsets.length; k += 2) {
    const tx = gx + offsets[k];
    const ty = gy + offsets[k + 1];
    if (tx >= 0 && tx < spec.gridW && ty >= 0 && ty < spec.gridH) {
      occ[ty * spec.gridW + tx] = 1;
    }
  }
}

type RadialBias = {
  mode: "center" | "edge";
  weight: number;
};

function pointOnRectPerimeter(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  u: number,
): [number, number] {
  const w = Math.max(0, maxX - minX);
  const h = Math.max(0, maxY - minY);
  const perim = 2 * (w + h);
  if (perim <= 0) return [(minX + maxX) / 2, (minY + maxY) / 2];
  let d = (((u % 1) + 1) % 1) * perim;
  if (d <= w) return [minX + d, minY];
  d -= w;
  if (d <= h) return [maxX, minY + d];
  d -= h;
  if (d <= w) return [maxX - d, maxY];
  d -= w;
  return [minX, maxY - d];
}

function findNearestFreeCell(
  occ: Uint8Array,
  spec: GridSpec,
  targetGX: number,
  targetGY: number,
  offsets: number[],
  radialBias?: RadialBias,
): [number, number] | null {
  let bestGX = -1;
  let bestGY = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  const count = spec.candX.length;

  if (!radialBias || radialBias.weight <= 0) {
    for (let idx = 0; idx < count; idx++) {
      const gx = spec.candX[idx];
      const gy = spec.candY[idx];
      const dx = gx - targetGX;
      const dy = gy - targetGY;
      const d2 = dx * dx + dy * dy;
      if (d2 >= bestScore) continue;
      if (!collidesAt(occ, spec, gx, gy, offsets)) {
        bestGX = gx;
        bestGY = gy;
        bestScore = d2;
      }
    }
    return bestGX >= 0 ? [bestGX, bestGY] : null;
  }

  const { mode, weight } = radialBias;
  const radTable = mode === "center" ? spec.candCenter : spec.candEdge;

  for (let idx = 0; idx < count; idx++) {
    const radTerm = weight * radTable[idx];
    if (radTerm >= bestScore) continue;
    const gx = spec.candX[idx];
    const gy = spec.candY[idx];
    const dx = gx - targetGX;
    const dy = gy - targetGY;
    const rem = bestScore - radTerm;
    if (dx >= rem || -dx >= rem || dy >= rem || -dy >= rem) continue;
    const d2 = dx * dx + dy * dy;
    if (d2 >= rem * rem) continue;
    if (!collidesAt(occ, spec, gx, gy, offsets)) {
      bestGX = gx;
      bestGY = gy;
      bestScore = radTerm + Math.sqrt(d2);
    }
  }
  return bestGX >= 0 ? [bestGX, bestGY] : null;
}

function clampCenterToBounds(
  x: number,
  y: number,
  spec: GridSpec,
  offsets: number[],
  size: number,
): { x: number; y: number } {
  let minOX = Number.POSITIVE_INFINITY;
  let maxOX = Number.NEGATIVE_INFINITY;
  let minOY = Number.POSITIVE_INFINITY;
  let maxOY = Number.NEGATIVE_INFINITY;

  for (let k = 0; k < offsets.length; k += 2) {
    const ox = offsets[k] * CELL;
    const oy = offsets[k + 1] * CELL;
    if (ox < minOX) minOX = ox;
    if (ox > maxOX) maxOX = ox;
    if (oy < minOY) minOY = oy;
    if (oy > maxOY) maxOY = oy;
  }

  if (!Number.isFinite(minOX)) {
    const half = size * 0.48;
    minOX = -half;
    maxOX = half;
    minOY = -half;
    maxOY = half;
  }

  // Keep all opaque pixels of the sticker strictly inside the poster's inner bounds
  const minX = spec.minGX * CELL - minOX;
  const maxX = spec.maxGX * CELL - maxOX;
  const minY = spec.minGY * CELL - minOY;
  const maxY = spec.maxGY * CELL - maxOY;

  return {
    x: minX <= maxX ? Math.max(minX, Math.min(maxX, x)) : spec.centerX,
    y: minY <= maxY ? Math.max(minY, Math.min(maxY, y)) : spec.centerY,
  };
}

function findNearestFreeCellFine(
  occ: Uint8Array,
  spec: GridSpec,
  targetGX: number,
  targetGY: number,
  offsets: number[],
): [number, number] | null {
  let bestGX = -1;
  let bestGY = -1;
  let bestD2 = Number.POSITIVE_INFINITY;
  for (let gy = spec.minGY + 1; gy <= spec.maxGY - 1; gy++) {
    const dy = gy - targetGY;
    if (dy * dy >= bestD2) continue;
    for (let gx = spec.minGX + 1; gx <= spec.maxGX - 1; gx++) {
      const dx = gx - targetGX;
      const d2 = dx * dx + dy * dy;
      if (d2 >= bestD2) continue;
      if (!collidesAt(occ, spec, gx, gy, offsets)) {
        bestGX = gx;
        bestGY = gy;
        bestD2 = d2;
      }
    }
  }
  return bestGX >= 0 ? [bestGX, bestGY] : null;
}

function hitTestSticker(stickers: PackedSticker[], stageX: number, stageY: number): PackedSticker | null {
  for (let i = stickers.length - 1; i >= 0; i--) {
    const st = stickers[i];
    const half = st.size / 2;
    const dx = stageX - st.x;
    const dy = stageY - st.y;
    if (dx * dx + dy * dy > half * half * 2.05) continue;
    const rad = (-st.rotate * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;
    if (Math.abs(rx) > half || Math.abs(ry) > half) continue;
    const key = st.species.key ?? st.species.name;
    const mask = alphaMaskCache.get(key) ?? FALLBACK_MASK;
    const u = Math.floor((rx / st.size + 0.5) * mask.grid);
    const v = Math.floor((ry / st.size + 0.5) * mask.grid);
    if (u >= 0 && u < mask.grid && v >= 0 && v < mask.grid && mask.cells[v * mask.grid + u]) {
      return st;
    }
  }
  return null;
}

// Local-only reflow: moves `movedKey` to `(targetX, targetY)`, keeps all non-colliding birds untouched
// at their base coordinates, and shifts ONLY colliding neighbors to their nearest open pocket.
function reflowNeighbors(
  baseStickers: PackedSticker[],
  spec: GridSpec,
  movedKey: string,
  targetX: number,
  targetY: number,
): Record<string, { x: number; y: number }> {
  const moved = baseStickers.find(s => (s.species.key ?? s.species.name) === movedKey);
  if (!moved) {
    return Object.fromEntries(baseStickers.map(s => [s.species.key ?? s.species.name, { x: s.x, y: s.y }]));
  }

  const movedOffsets = stickerOffsets(movedKey, moved.size, moved.rotate);
  const clampedMoved = clampCenterToBounds(targetX, targetY, spec, movedOffsets, moved.size);
  let clampedX = clampedMoved.x;
  let clampedY = clampedMoved.y;
  let movedGX = Math.round(clampedX / CELL);
  let movedGY = Math.round(clampedY / CELL);

  const occ = new Uint8Array(spec.gridW * spec.gridH);
  stampCenterHole(occ, spec, baseStickers.length);

  // Prevent dropping the moved sticker onto the center title/counter hole
  if (collidesAt(occ, spec, movedGX, movedGY, movedOffsets)) {
    const safeHit =
      findNearestFreeCell(occ, spec, movedGX, movedGY, movedOffsets) ??
      findNearestFreeCellFine(occ, spec, movedGX, movedGY, movedOffsets);
    if (safeHit) {
      movedGX = safeHit[0];
      movedGY = safeHit[1];
      const safeClamped = clampCenterToBounds(movedGX * CELL, movedGY * CELL, spec, movedOffsets, moved.size);
      clampedX = safeClamped.x;
      clampedY = safeClamped.y;
    }
  }

  stampOffsets(occ, spec, movedGX, movedGY, movedOffsets);

  const result: Record<string, { x: number; y: number }> = {
    [movedKey]: { x: clampedX, y: clampedY },
  };

  type Other = { key: string; st: PackedSticker; gx: number; gy: number; offsets: number[] };
  const colliding: Other[] = [];

  for (const st of baseStickers) {
    const key = st.species.key ?? st.species.name;
    if (key === movedKey) continue;
    const gx = Math.round(st.x / CELL);
    const gy = Math.round(st.y / CELL);
    const offsets = stickerOffsets(key, st.size, st.rotate);
    if (!collidesAt(occ, spec, gx, gy, offsets, true)) {
      stampOffsets(occ, spec, gx, gy, offsets);
      result[key] = { x: st.x, y: st.y };
    } else {
      colliding.push({ key, st, gx, gy, offsets });
    }
  }

  colliding.sort((a, b) => b.st.size - a.st.size);
  for (const item of colliding) {
    const hit =
      findNearestFreeCell(occ, spec, item.gx, item.gy, item.offsets) ??
      findNearestFreeCellFine(occ, spec, item.gx, item.gy, item.offsets);
    if (hit) {
      stampOffsets(occ, spec, hit[0], hit[1], item.offsets);
      result[item.key] = clampCenterToBounds(hit[0] * CELL, hit[1] * CELL, spec, item.offsets, item.st.size);
    } else {
      const dx = item.st.x - clampedX || 1;
      const dy = item.st.y - clampedY || 1;
      const len = Math.hypot(dx, dy) || 1;
      const push = Math.max(24, (moved.size + item.st.size) * 0.35);
      result[item.key] = clampCenterToBounds(
        item.st.x + (dx / len) * push,
        item.st.y + (dy / len) * push,
        spec,
        item.offsets,
        item.st.size,
      );
    }
  }

  return result;
}

// Rectangular alpha-mask packing for any poster aspect ratio with real-world bird size scaling:
function packRectStickers(
  entries: { species: StickerSpecies; cdnUrl: string; rawUrl: string; sizeCm: number }[],
  spec: GridSpec,
  seed: number,
  sizeWeight: number,
  sizePlacement: PosterSizePlacement,
  maskVersion: number,
) {
  void maskVersion;
  const n = entries.length;
  if (!n) {
    return {
      stickers: [] as PackedSticker[],
      centerX: spec.centerX,
      centerY: spec.centerY,
      width: spec.width,
      height: spec.height,
    };
  }

  const { holeHalfW, holeHalfH } = holeDims(spec, n);
  const usableW = spec.width - PAD * 2;
  const usableH = spec.stickerBottom - spec.stickerTop;
  const usableArea = usableW * usableH - holeHalfW * 2 * (holeHalfH * 2);

  const p = sizeExponent(sizeWeight);
  const medianCm = medianSizeCm(entries.map(e => e.sizeCm));

  const withFactor = entries.map(e => {
    const h = hashString(`${e.species.key ?? e.species.name}#ord#${seed}`);
    const jitterAmp = Math.max(0, 1 - sizeWeight / 85) * 0.06;
    const jitter = 1 + ((h % 15) / 7 - 1) * jitterAmp;
    const factor = (p > 0 ? Math.pow(e.sizeCm / medianCm, p) : 1) * jitter;
    return { ...e, factor, ordHash: h };
  });

  const ordered = [...withFactor].sort((a, b) => {
    if (p > 0.04 || sizePlacement !== "default") {
      const diff = b.factor - a.factor;
      if (Math.abs(diff) > 0.04) return diff;
      if (sizePlacement !== "default" && b.sizeCm !== a.sizeCm) return b.sizeCm - a.sizeCm;
    }
    return a.ordHash - b.ordHash;
  });

  const sumF2 = ordered.reduce((acc, e) => acc + e.factor * e.factor, 0);
  const maxF = ordered.reduce((m, e) => Math.max(m, e.factor), 1);

  const A1 = 0.7548776662466927;
  const A2 = 0.5698402909980532;
  const PHI = 0.6180339887498949;
  const seedOffX = (hashString(`sx#${seed}`) % 10000) / 10000;
  const seedOffY = (hashString(`sy#${seed}`) % 10000) / 10000;
  const seedPerim = (hashString(`sp#${seed}`) % 10000) / 10000;
  const totalArea = Math.max(0.01, sumF2);

  const maxStickerPx = Math.min(330, Math.round(Math.min(usableW, usableH) * 0.64));
  const areaScale = Math.sqrt(usableArea / (totalArea * 0.86));
  const maxAllowedByGiant = maxStickerPx / maxF;
  const maxAllowedUniform = p < 0.05 ? 134 : maxStickerPx;
  const initialUnitScale = Math.min(areaScale, maxAllowedByGiant, maxAllowedUniform);

  const attemptPack = (unitScale: number): { placed: PackedSticker[]; allFit: boolean } => {
    const occ = new Uint8Array(spec.gridW * spec.gridH);
    stampCenterHole(occ, spec, n);

    const placed: PackedSticker[] = [];
    let allFit = true;
    let cumArea = 0;

    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      const maskKey = entry.species.key ?? entry.species.name;
      const h = hashString(`${maskKey}#${seed}#${i}`);
      const minSize = n > 600 ? 9 : n > 350 ? 11 : 12;
      const size = Math.max(minSize, Math.round(unitScale * entry.factor));
      const rotate = (((h >>> 5) % 9) - 4) * 0.7;

      const offsets = stickerOffsets(maskKey, size, rotate);
      const halfSpan = size / (2 * CELL);

      const f2 = entry.factor * entry.factor;
      const areaMid = Math.min(1, (cumArea + f2 * 0.5) / totalArea);
      cumArea += f2;

      const margin = Math.max(4, Math.ceil(halfSpan * 0.72));
      const tMinX = Math.min(spec.centerGX, spec.minGX + margin);
      const tMaxX = Math.max(spec.centerGX, spec.maxGX - margin);
      const tMinY = Math.min(spec.centerGY, spec.minGY + margin);
      const tMaxY = Math.max(spec.centerGY, spec.maxGY - margin);

      let targetGX: number;
      let targetGY: number;
      let radialBias: RadialBias | undefined;

      if (sizePlacement === "default") {
        const ux = (seedOffX + (i + 1) * A1) % 1;
        const uy = (seedOffY + (i + 1) * A2) % 1;
        targetGX = tMinX + ux * (tMaxX - tMinX);
        targetGY = tMinY + uy * (tMaxY - tMinY);

        if (
          Math.abs(targetGX - spec.centerGX) < holeHalfW / CELL &&
          Math.abs(targetGY - spec.centerGY) < holeHalfH / CELL
        ) {
          if (spec.width > spec.height) {
            targetGX =
              targetGX < spec.centerGX
                ? Math.max(tMinX, spec.centerGX - holeHalfW / CELL - margin * 0.75)
                : Math.min(tMaxX, spec.centerGX + holeHalfW / CELL + margin * 0.75);
          } else {
            targetGY =
              targetGY < spec.centerGY
                ? Math.max(tMinY, spec.centerGY - holeHalfH / CELL - margin * 0.75)
                : Math.min(tMaxY, spec.centerGY + holeHalfH / CELL + margin * 0.75);
          }
        }
      } else {
        const uPerim = (seedPerim + (i + 0.5) * PHI) % 1;
        const [perimX, perimY] = pointOnRectPerimeter(tMinX, tMaxX, tMinY, tMaxY, uPerim);
        let rTarget = sizePlacement === "center" ? Math.sqrt(areaMid) : Math.sqrt(Math.max(0, 1 - areaMid));

        if (sizePlacement === "center") {
          if (areaMid < 0.4) {
            const t = 1 - areaMid / 0.4;
            radialBias = { mode: "center", weight: 0.45 + t * 0.75 };
          } else if (areaMid < 0.72) {
            const t = 1 - (areaMid - 0.4) / 0.32;
            radialBias = { mode: "center", weight: 0.05 + t * 0.35 };
          } else if (i % 4 === 0) {
            // Tuck a subset of small birds into pockets between large center stickers
            rTarget = 0.22 + ((h >>> 11) % 36) / 100;
            radialBias = { mode: "center", weight: 0.25 };
          } else {
            const t = (areaMid - 0.72) / 0.28;
            radialBias = { mode: "edge", weight: 0.15 + t * 0.45 };
          }
        } else {
          if (areaMid < 0.35) {
            const t = 1 - areaMid / 0.35;
            radialBias = { mode: "edge", weight: 0.45 + t * 0.75 };
          } else if (areaMid < 0.7) {
            const t = 1 - (areaMid - 0.35) / 0.35;
            radialBias = { mode: "edge", weight: 0.05 + t * 0.35 };
          } else if (i % 3 === 0) {
            // Tuck a subset of small birds into empty pockets between large outer stickers
            rTarget = 0.74 + ((h >>> 11) % 24) / 100;
            radialBias = { mode: "edge", weight: 0.25 };
          } else {
            const t = (areaMid - 0.7) / 0.3;
            radialBias = { mode: "center", weight: 0.35 + t * 0.55 };
          }
        }

        const rdx = perimX - spec.centerGX;
        const rdy = perimY - spec.centerGY;
        const holeGX = holeHalfW / CELL + margin * 0.55;
        const holeGY = holeHalfH / CELL + margin * 0.55;
        const tx = Math.abs(rdx) > 1e-3 ? holeGX / Math.abs(rdx) : Number.POSITIVE_INFINITY;
        const ty = Math.abs(rdy) > 1e-3 ? holeGY / Math.abs(rdy) : Number.POSITIVE_INFINITY;
        const effR = Math.min(1, Math.max(rTarget, Math.min(tx, ty)));

        targetGX = spec.centerGX + rdx * effR;
        targetGY = spec.centerGY + rdy * effR;
      }

      const hit = findNearestFreeCell(occ, spec, targetGX, targetGY, offsets, radialBias);
      if (!hit) {
        allFit = false;
        break;
      }

      stampOffsets(occ, spec, hit[0], hit[1], offsets);

      placed.push({
        species: { ...entry.species, sizeCm: entry.sizeCm },
        cdnUrl: entry.cdnUrl,
        rawUrl: entry.rawUrl,
        x: hit[0] * CELL,
        y: hit[1] * CELL,
        size,
        rotate,
      });
    }

    return { placed, allFit };
  };

  let scaleFactor = 1;
  let result = attemptPack(initialUnitScale);
  for (let retry = 0; retry < 9 && !result.allFit; retry++) {
    scaleFactor *= 0.87;
    result = attemptPack(initialUnitScale * scaleFactor);
  }

  return {
    stickers: result.placed,
    centerX: spec.centerX,
    centerY: spec.centerY,
    width: spec.width,
    height: spec.height,
  };
}

const STAGE_SCALE = 2;

type SavedPosterExport = {
  kind: "image" | "video";
  url: string;
  file: File;
  filename: string;
};

type VideoExportState =
  | { phase: "prep"; loaded: number; total: number }
  | { phase: "record"; progress: number };

function drawPosterFrameChrome(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  count: number,
  centerSubtitle: string,
  footerLabel: string,
) {
  ctx.strokeStyle = "#e4e1d8";
  ctx.lineWidth = 1.25;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#1a1d24";
  ctx.font = `800 58px ${POSTER_FONT}`;
  ctx.fillText(String(count), centerX, centerY - 14);
  ctx.font = `600 13px ${POSTER_FONT}`;
  ctx.fillStyle = "#5c636e";
  ctx.fillText(centerSubtitle, centerX, centerY + 23);
  ctx.font = `500 11px ${POSTER_FONT}`;
  ctx.fillStyle = "#818891";
  ctx.fillText(footerLabel.length > 32 ? footerLabel.slice(0, 31) + "…" : footerLabel, centerX, centerY + 43);
  ctx.restore();
}

let cachedStickerDict: StickerDict | null = null;
let stickerDictPromise: Promise<StickerDict | null> | null = null;

export function loadStickerDict(): Promise<StickerDict | null> {
  if (cachedStickerDict) return Promise.resolve(cachedStickerDict);
  if (!stickerDictPromise) {
    stickerDictPromise = import("bird-taxonomy/data/species-stickers.json")
      .then(mod => {
        cachedStickerDict = (mod.default ?? mod) as unknown as StickerDict;
        return cachedStickerDict;
      })
      .catch(() => null);
  }
  return stickerDictPromise;
}

export function stickerUrlsForCode(dict: StickerDict, code?: string): { cdnUrl: string; rawUrl: string } | null {
  const key = code?.toLowerCase();
  if (!key || !Object.hasOwn(dict.byCode, key)) return null;
  const [dirIdx, slug] = dict.byCode[key];
  const rel = `${dict.dirs[dirIdx]}/${slug}.webp`;
  return { cdnUrl: dict.cdn + rel, rawUrl: dict.raw + rel };
}

export function BirdStickerThumb({
  code,
  name,
  expand,
}: {
  code?: string;
  name: string;
  expand: (src: string) => void;
}) {
  const { isKo } = useLang();
  const ref = useRef<HTMLSpanElement>(null);
  const [dict, setDict] = useState<StickerDict | null>(() => cachedStickerDict);
  const [inView, setInView] = useState(false);
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setStage(0);
  }, [code]);

  useEffect(() => {
    if (dict || !code) return;
    let alive = true;
    loadStickerDict().then(loaded => {
      if (alive && loaded) setDict(loaded);
    });
    return () => {
      alive = false;
    };
  }, [dict, code]);

  const urls = dict ? stickerUrlsForCode(dict, code) : null;

  useEffect(() => {
    if (!urls) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        setInView(entries.some(e => e.isIntersecting));
      },
      { rootMargin: "420px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [urls?.cdnUrl, urls?.rawUrl]);

  const src = urls && inView ? (stage === 0 ? urls.cdnUrl : stage === 1 ? urls.rawUrl : "") : "";
  const expandSrc = urls ? (stage === 1 ? urls.rawUrl : urls.cdnUrl) : "";

  return (
    <span ref={ref} className="bird-sticker-thumb" aria-hidden={!src}>
      {src ? (
        <button
          type="button"
          aria-label={isKo ? `${name} 스티커 확대` : `Enlarge ${name} sticker`}
          aria-haspopup="dialog"
          onClick={() => expand(expandSrc)}
        >
          <img
            src={src}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setStage(prev => (prev === 0 ? 1 : 2))}
          />
        </button>
      ) : (
        <Bird size={15} />
      )}
    </span>
  );
}

type DragSession = {
  key: string;
  pointerId: number;
  pointerType: string;
  moved: boolean;
  startClientX: number;
  startClientY: number;
  grabOffsetX: number;
  grabOffsetY: number;
  curX: number;
  curY: number;
  sticker: PackedSticker;
  offsets: number[];
  baseStickers: PackedSticker[];
};

function DragGhostSprite({
  sprite,
  st,
  x,
  y,
}: {
  sprite: HTMLCanvasElement | undefined;
  st: PackedSticker;
  x: number;
  y: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [useRaw, setUseRaw] = useState(false);

  useEffect(() => {
    setUseRaw(false);
  }, [st.cdnUrl, st.rawUrl]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !sprite) return;
    el.width = sprite.width;
    el.height = sprite.height;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.drawImage(sprite, 0, 0);
  }, [sprite]);

  const style: React.CSSProperties = {
    left: x - st.size / 2,
    top: y - st.size / 2,
    width: st.size,
    height: st.size,
    transform: `rotate(${st.rotate}deg) scale(1.08)`,
  };

  if (sprite) {
    return <canvas ref={canvasRef} className="sticker-drag-ghost" aria-hidden="true" style={style} />;
  }
  return (
    <img
      className="sticker-drag-ghost"
      src={useRaw ? st.rawUrl : st.cdnUrl}
      alt=""
      aria-hidden="true"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!useRaw) setUseRaw(true);
      }}
      style={style}
    />
  );
}

function drawStickerFullRes(ctx: CanvasRenderingContext2D, st: PackedSticker, img: HTMLImageElement) {
  const fit = containRect(img.naturalWidth, img.naturalHeight, st.size);
  ctx.save();
  ctx.translate(st.x, st.y);
  ctx.rotate((st.rotate * Math.PI) / 180);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, -st.size / 2 + fit.x, -st.size / 2 + fit.y, fit.w, fit.h);
  ctx.restore();
}

export function BirdStickerPoster({
  items,
  title,
  period,
  filterLabel,
  mobileApp,
  centerSubtitle = "L I F E  L I S T",
}: {
  items: StickerSpecies[];
  title: string;
  period: string;
  filterLabel: string;
  mobileApp: boolean;
  centerSubtitle?: string;
}) {
  const { isKo, L } = useLang();
  const [posterSettingsOpen, setPosterSettingsOpen] = useState(false);
  const posterSettingsRef = useRef<HTMLDivElement>(null);
  const [dict, setDict] = useState<StickerDict | undefined>(() => cachedStickerDict ?? undefined);
  const [sizes, setSizes] = useState<SizeDict | undefined>(() => getCachedSizeDict() ?? undefined);
  const [seed, setSeed] = useState(() => Math.round(loadNumberPref("poster.seed", 1, 1, 999999)));
  const [sizeWeight, setSizeWeight] = useState(() => Math.round(loadNumberPref("poster.sizeWeight", 50, 0, 100)));
  const [sizePlacement, setSizePlacement] = useState<PosterSizePlacement>(() =>
    loadPref<PosterSizePlacement>(
      "poster.sizePlacement",
      "default",
      (v): v is PosterSizePlacement => v === "default" || v === "center" || v === "edge",
    ),
  );
  const [ratio, setRatio] = useState<PosterRatioId>(() =>
    loadPref<PosterRatioId>(
      "poster.ratio",
      "9:16",
      (v): v is PosterRatioId => typeof v === "string" && v in POSTER_RATIOS,
    ),
  );

  useEffect(() => {
    savePref("poster.seed", seed);
    savePref("poster.sizeWeight", sizeWeight);
    savePref("poster.sizePlacement", sizePlacement);
    savePref("poster.ratio", ratio);
  }, [seed, sizeWeight, sizePlacement, ratio]);

  useEffect(() => {
    if (!posterSettingsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!posterSettingsRef.current?.contains(event.target as Node)) setPosterSettingsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPosterSettingsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [posterSettingsOpen]);
  const [saving, setSaving] = useState(false);
  const [videoState, setVideoState] = useState<VideoExportState | null>(null);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(() =>
    Math.round(loadNumberPref("poster.videoDurationSec", 10, 3, 60)),
  );
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [savedExport, setSavedExport] = useState<SavedPosterExport | null>(null);
  const saveDialogRef = useRef<HTMLDialogElement>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement>(null);
  const videoAbortRef = useRef<VideoAbortHandle | null>(null);
  const { hint, showHint, clearHint, preview } = useBirdPreview();
  const [maskVersion, setMaskVersion] = useState(0);
  const [customPositions, setCustomPositions] = useState<Record<string, { x: number; y: number }> | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<{ key: string; st: PackedSticker; x: number; y: number } | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawnKeysRef = useRef<Set<string>>(new Set());
  const posterSpritesRef = useRef<Map<string, { px: number; canvas: HTMLCanvasElement }>>(new Map());
  const [stageWidth, setStageWidth] = useState(420);

  const ratioCfg = POSTER_RATIOS[ratio];
  const spec = useMemo(() => getGridSpec(ratioCfg.width, ratioCfg.height), [ratioCfg.width, ratioCfg.height]);

  useEffect(() => {
    if (!dict) {
      loadStickerDict().then(loaded => {
        if (loaded) setDict(loaded);
      });
    }
    if (!sizes) {
      loadSizeDict().then(loaded => {
        if (loaded) setSizes(loaded);
      });
    }
  }, [dict, sizes]);

  // Free GPU canvas backing store promptly on unmount (critical for iOS Safari Jetsam).
  useEffect(() => {
    return () => {
      const sc = stageCanvasRef.current;
      if (sc) {
        sc.width = 0;
        sc.height = 0;
      }
    };
  }, []);

  useEffect(() => {
    const el = saveDialogRef.current;
    if (!el) return;
    if (savedExport && !el.open) el.showModal();
    else if (!savedExport && el.open) el.close();
  }, [savedExport]);

  const closeSaveDialog = useCallback(() => {
    setSavedExport(prev => {
      if (prev) {
        try {
          URL.revokeObjectURL(prev.url);
        } catch {}
      }
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      for (const entry of posterSpritesRef.current.values()) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
      posterSpritesRef.current.clear();
      setSavedExport(prev => {
        if (prev) {
          try {
            URL.revokeObjectURL(prev.url);
          } catch {}
        }
        return null;
      });
    };
  }, []);

  const matched = useMemo(() => {
    if (!dict) return [];
    const list: { species: StickerSpecies; cdnUrl: string; rawUrl: string; sizeCm: number }[] = [];
    for (const s of items) {
      const urls = stickerUrlsForCode(dict, s.code);
      if (!urls) continue;
      list.push({ species: s, ...urls, sizeCm: speciesSizeCm(sizes, s.code) });
    }
    return list;
  }, [dict, sizes, items]);

  const stageMounted = Boolean(dict && matched.length);

  useEffect(() => {
    if (!stageMounted) return;
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ratio, stageMounted]);

  const layoutSignature = useMemo(
    () =>
      `${seed}|${sizeWeight}|${sizePlacement}|${ratio}|${sizes ? 1 : 0}|${matched.map(v => v.species.key ?? v.species.name).join(",")}`,
    [seed, sizeWeight, sizePlacement, ratio, sizes, matched],
  );

  useEffect(() => {
    dragRef.current = null;
    setCustomPositions(null);
    setDraggingKey(null);
    setDragGhost(null);
  }, [layoutSignature]);

  const packed = useMemo(
    () => packRectStickers(matched, spec, seed, sizeWeight, sizePlacement, maskVersion),
    [matched, spec, seed, sizeWeight, sizePlacement, maskVersion],
  );

  const displayStickers = useMemo(() => {
    if (!customPositions) return packed.stickers;
    return packed.stickers.map(st => {
      const key = st.species.key ?? st.species.name;
      const pos = customPositions[key];
      return pos ? { ...st, x: pos.x, y: pos.y } : st;
    });
  }, [packed.stickers, customPositions]);

  const scale = stageWidth / packed.width;

  // Draw cached right-sized sprites synchronously (<10ms even for 700-1,300 birds — zero flash on drag!),
  // and stream-load only missing sprites while releasing full-resolution decoded images immediately.
  // Total sprite memory stays ~10-15MB regardless of species count because total poster area is fixed.
  useEffect(() => {
    const canvas = stageCanvasRef.current;
    if (!canvas) return;
    let alive = true;

    const targetW = packed.width * STAGE_SCALE;
    const targetH = packed.height * STAGE_SCALE;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(STAGE_SCALE, 0, 0, STAGE_SCALE, 0, 0);
    ctx.fillStyle = "#f7f6f2";
    ctx.fillRect(0, 0, packed.width, packed.height);
    drawnKeysRef.current = new Set();

    const cache = posterSpritesRef.current;
    const wantedPx = new Map<string, number>();
    for (const st of displayStickers) {
      const key = st.species.key ?? st.species.name;
      wantedPx.set(key, Math.max(16, Math.ceil(st.size * STAGE_SCALE)));
    }
    for (const [key, entry] of cache) {
      const need = wantedPx.get(key);
      if (!need || entry.px !== need) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
        cache.delete(key);
      }
    }

    const total = displayStickers.length;
    if (!total) {
      setLoadProgress(null);
      return;
    }

    const missing: PackedSticker[] = [];
    for (const st of displayStickers) {
      const key = st.species.key ?? st.species.name;
      const hit = cache.get(key);
      if (hit) {
        if (key !== draggingKey) {
          ctx.save();
          ctx.translate(st.x, st.y);
          ctx.rotate((st.rotate * Math.PI) / 180);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(hit.canvas, -st.size / 2, -st.size / 2, st.size, st.size);
          ctx.restore();
          drawnKeysRef.current.add(key);
        }
      } else {
        missing.push(st);
      }
    }

    if (!missing.length) {
      setLoadProgress(null);
      return;
    }

    let loadedCount = total - missing.length;
    let newMasks = 0;
    let lastProgressUpdate = 0;
    if (missing.length > 80) {
      setLoadProgress({ loaded: loadedCount, total });
    } else {
      setLoadProgress(null);
    }

    const tasks = missing.map(st => {
      const key = st.species.key ?? st.species.name;
      const spPx = wantedPx.get(key) ?? Math.max(16, Math.ceil(st.size * STAGE_SCALE));
      return loadCorsStickerImage(st.cdnUrl, st.rawUrl).then(img => {
        if (!alive) {
          if (img) img.src = "";
          return;
        }
        if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
          if (!alphaMaskCache.has(key)) {
            const mask = extractAlphaMask(img);
            if (mask) {
              alphaMaskCache.set(key, mask);
              newMasks++;
            }
          }
          const sprite = document.createElement("canvas");
          sprite.width = spPx;
          sprite.height = spPx;
          const sctx = sprite.getContext("2d");
          if (sctx) {
            const fit = containRect(img.naturalWidth, img.naturalHeight, spPx);
            sctx.imageSmoothingEnabled = true;
            sctx.imageSmoothingQuality = "high";
            sctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
          }
          cache.set(key, { px: spPx, canvas: sprite });

          if (key !== draggingKey) {
            ctx.save();
            ctx.translate(st.x, st.y);
            ctx.rotate((st.rotate * Math.PI) / 180);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(sprite, -st.size / 2, -st.size / 2, st.size, st.size);
            ctx.restore();
            drawnKeysRef.current.add(key);
          }
          // Release full-resolution decoded bitmap immediately.
          img.src = "";
        } else if (img) {
          img.src = "";
        }
        loadedCount++;
        if (missing.length > 80) {
          const now = performance.now();
          if (loadedCount === total || now - lastProgressUpdate > 120) {
            lastProgressUpdate = now;
            setLoadProgress(loadedCount < total ? { loaded: loadedCount, total } : null);
          }
        }
      });
    });

    Promise.all(tasks).then(() => {
      if (!alive) return;
      setLoadProgress(null);
      if (newMasks > 0) {
        setMaskVersion(v => v + 1);
      }
    });

    return () => {
      alive = false;
    };
  }, [displayStickers, packed.width, packed.height, draggingKey]);

  function clientToStage(clientX: number, clientY: number): { x: number; y: number } | null {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const innerW = el.clientWidth;
    const innerH = el.clientHeight;
    if (innerW <= 0 || innerH <= 0) return null;
    return {
      x: ((clientX - (rect.left + el.clientLeft)) / innerW) * packed.width,
      y: ((clientY - (rect.top + el.clientTop)) / innerH) * packed.height,
    };
  }

  function releaseCapture(el: HTMLElement | null, pointerId: number) {
    if (!el) return;
    try {
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    } catch {}
  }

  function cancelDrag(e?: React.PointerEvent<HTMLElement>) {
    const sess = dragRef.current;
    if (!sess) return;
    dragRef.current = null;
    releaseCapture(e?.currentTarget ?? null, sess.pointerId);
    setDraggingKey(null);
    setDragGhost(null);
  }

  function handleStagePointerDown(e: React.PointerEvent<HTMLElement>) {
    if (videoState || !e.isPrimary || e.button !== 0) return;
    const pt = clientToStage(e.clientX, e.clientY);
    if (!pt) return;
    const hit = hitTestSticker(displayStickers, pt.x, pt.y);
    if (!hit) {
      if (hint?.touch) clearHint();
      return;
    }
    const key = hit.species.key ?? hit.species.name;
    const offsets = stickerOffsets(key, hit.size, hit.rotate);
    const sess: DragSession = {
      key,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      grabOffsetX: pt.x - hit.x,
      grabOffsetY: pt.y - hit.y,
      curX: hit.x,
      curY: hit.y,
      sticker: hit,
      offsets,
      baseStickers: displayStickers.map(s => ({ ...s })),
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    dragRef.current = sess;
  }

  function handleStagePointerMove(e: React.PointerEvent<HTMLElement>) {
    const sess = dragRef.current;
    if (sess && sess.pointerId === e.pointerId) {
      const dxPx = e.clientX - sess.startClientX;
      const dyPx = e.clientY - sess.startClientY;
      if (!sess.moved) {
        if (Math.hypot(dxPx, dyPx) < 5) return;
        sess.moved = true;
        clearHint();
        setDraggingKey(sess.key);
      }

      e.preventDefault();
      const pt = clientToStage(e.clientX, e.clientY);
      if (!pt) return;
      const clamped = clampCenterToBounds(
        pt.x - sess.grabOffsetX,
        pt.y - sess.grabOffsetY,
        spec,
        sess.offsets,
        sess.sticker.size,
      );
      sess.curX = clamped.x;
      sess.curY = clamped.y;
      setDragGhost({ key: sess.key, st: sess.sticker, x: clamped.x, y: clamped.y });
      return;
    }

    if (e.pointerType === "mouse" && !videoState) {
      const pt = clientToStage(e.clientX, e.clientY);
      const hit = pt ? hitTestSticker(displayStickers, pt.x, pt.y) : null;
      if (hit) {
        const key = hit.species.key ?? hit.species.name;
        if (hoveredKey !== key) setHoveredKey(key);
        showHint(hit.species, e.clientX, e.clientY, false);
      } else {
        if (hoveredKey !== null) setHoveredKey(null);
        clearHint();
      }
    }
  }

  function handleStagePointerUp(e: React.PointerEvent<HTMLElement>) {
    const sess = dragRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    dragRef.current = null;
    releaseCapture(e.currentTarget, sess.pointerId);

    if (sess.moved) {
      const nextPositions = reflowNeighbors(sess.baseStickers, spec, sess.key, sess.curX, sess.curY);
      setCustomPositions(nextPositions);
      setDraggingKey(null);
      setDragGhost(null);
      return;
    }

    setDraggingKey(null);
    setDragGhost(null);

    const species = sess.sticker.species;
    if (sess.pointerType === "touch") {
      if (hint?.touch && hint.species.name === species.name && hint.species.url === species.url) {
        clearHint();
        if (species.url) {
          if (mobileApp) window.location.href = species.url;
          else window.open(species.url, "_blank", "noopener,noreferrer");
        }
      } else {
        showHint(species, e.clientX, e.clientY, true);
      }
    } else if (species.url) {
      if (mobileApp) window.location.href = species.url;
      else window.open(species.url, "_blank", "noopener,noreferrer");
    }
  }

  function handleStagePointerLeave(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType === "mouse" && !dragRef.current) {
      if (hoveredKey !== null) setHoveredKey(null);
      clearHint();
    }
  }

  async function shareSavedExport(exp: SavedPosterExport): Promise<boolean> {
    return shareFileIfPossible(exp.file, exp.filename);
  }

  async function downloadPng() {
    if (saving || !displayStickers.length) return;
    setSaving(true);
    let exportCanvas: HTMLCanvasElement | null = null;
    try {
      exportCanvas = document.createElement("canvas");
      exportCanvas.width = packed.width * STAGE_SCALE;
      exportCanvas.height = packed.height * STAGE_SCALE;
      const ctx = exportCanvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");

      const stageCanvas = stageCanvasRef.current;
      const drawn = drawnKeysRef.current;
      if (stageCanvas && stageCanvas.width === exportCanvas.width && stageCanvas.height === exportCanvas.height) {
        // Fast path (~30ms): stageCanvas already holds full-res 2x stickers!
        ctx.drawImage(stageCanvas, 0, 0);
        ctx.scale(STAGE_SCALE, STAGE_SCALE);

        // Stream ONLY any stickers not yet drawn onto stageCanvas.
        const missing = displayStickers.filter(st => !drawn.has(st.species.key ?? st.species.name));
        if (missing.length) {
          await Promise.all(
            missing.map(st =>
              loadCorsStickerImage(st.cdnUrl, st.rawUrl).then(img => {
                if (!img) return;
                drawStickerFullRes(ctx, st, img);
                img.src = "";
              }),
            ),
          );
        }
      } else {
        ctx.scale(STAGE_SCALE, STAGE_SCALE);
        ctx.fillStyle = "#f7f6f2";
        ctx.fillRect(0, 0, packed.width, packed.height);
        await Promise.all(
          displayStickers.map(st =>
            loadCorsStickerImage(st.cdnUrl, st.rawUrl).then(img => {
              if (!img) return;
              drawStickerFullRes(ctx, st, img);
              img.src = "";
            }),
          ),
        );
      }

      drawPosterFrameChrome(
        ctx,
        packed.width,
        packed.height,
        packed.centerX,
        packed.centerY,
        matched.length,
        centerSubtitle,
        period ? `${filterLabel} · ${period}` : filterLabel,
      );

      const blob = await new Promise<Blob | null>(resolve => exportCanvas!.toBlob(b => resolve(b), "image/png"));
      exportCanvas.width = 0;
      exportCanvas.height = 0;
      exportCanvas = null;

      if (!blob) throw new Error(L("PNG 인코딩 실패", "PNG encoding failed"));

      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      const filename = `${safeName}_${ratioCfg.fileTag}_${isKo ? "포스터" : "poster"}.png`;
      const blobUrl = URL.createObjectURL(blob);
      const isTouchMobile =
        mobileApp || (typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));

      if (isTouchMobile) {
        const file = new File([blob], filename, { type: "image/png" });
        const exp: SavedPosterExport = { kind: "image", url: blobUrl, file, filename };
        const shared = await shareSavedExport(exp);
        if (shared) {
          URL.revokeObjectURL(blobUrl);
        } else {
          setSavedExport(prev => {
            if (prev) {
              try {
                URL.revokeObjectURL(prev.url);
              } catch {}
            }
            return exp;
          });
        }
      } else {
        const a = document.createElement("a");
        a.download = filename;
        a.href = blobUrl;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {}
        }, 15000);
      }
    } catch {
      alert(L("PNG 포스터 저장 중 오류가 발생했습니다.", "An error occurred while saving the PNG poster."));
    } finally {
      if (exportCanvas) {
        exportCanvas.width = 0;
        exportCanvas.height = 0;
      }
      setSaving(false);
    }
  }

  useEffect(() => {
    return () => {
      if (videoAbortRef.current) {
        videoAbortRef.current.cancelled = true;
        videoAbortRef.current.stop?.();
        videoAbortRef.current = null;
      }
    };
  }, []);

  function cancelVideoExport() {
    if (videoAbortRef.current) {
      videoAbortRef.current.cancelled = true;
      videoAbortRef.current.stop?.();
      videoAbortRef.current = null;
    }
    setVideoState(null);
  }

  useEffect(() => {
    savePref("poster.videoDurationSec", videoDurationSec);
  }, [videoDurationSec]);

  async function downloadVideo(durationSec = videoDurationSec) {
    if (saving || videoState || !displayStickers.length) return;
    const outCanvas = videoCanvasRef.current;
    if (!outCanvas || !canExportVideo(outCanvas)) {
      alert(
        L(
          "현재 브라우저에서는 영상 저장을 지원하지 않습니다. 최신 Chrome 또는 Safari에서 이용해 주세요.",
          "Video export is not supported in this browser. Please try the latest Chrome or Safari.",
        ),
      );
      return;
    }

    const abort: VideoAbortHandle = { cancelled: false };
    videoAbortRef.current = abort;

    const total = displayStickers.length;
    setVideoState({ phase: "prep", loaded: 0, total });

    // Fit within 720p macroblock area (921,600 px, 16px aligned) on mobile for 100% Android/iOS compatibility
    const isTouchMobile =
      mobileApp || (typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
    const maxPixels = isTouchMobile ? 921_600 : 2_100_000;
    const { outW, outH } = fitVideoDims(packed.width, packed.height, maxPixels, STAGE_SCALE);
    const sx = outW / packed.width;
    const sy = outH / packed.height;

    type AnimBird = {
      st: PackedSticker;
      sprite: HTMLCanvasElement | null;
      startMs: number;
      settled: boolean;
      extraRotSign: number;
    };

    const spritesToClean: HTMLCanvasElement[] = [];
    let settledCanvas: HTMLCanvasElement | null = null;

    try {
      // 1. Preload & shrink every sticker to its exact needed pixel sprite (keeps memory tiny even for 1,300+ birds)
      const shuffled = [...displayStickers];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      const { totalMs: TOTAL_MS, introMs: INTRO_MS, revealMs: REVEAL_MS, popMs: POP_MS } =
        computeVideoTimings(durationSec);

      let loadedCount = 0;
      let lastProgAt = 0;
      const birds: AnimBird[] = new Array(total);

      await Promise.all(
        shuffled.map((st, idx) => {
          const key = st.species.key ?? st.species.name;
          const cached = posterSpritesRef.current.get(key);
          const buildBird = (sprite: HTMLCanvasElement | null, owned: boolean) => {
            if (owned && sprite) spritesToClean.push(sprite);
            const frac = total > 1 ? idx / (total - 1) : 0;
            const jitter = total > 4 ? (Math.random() - 0.5) * Math.min(90, REVEAL_MS / total) : 0;
            const startMs = Math.max(INTRO_MS, INTRO_MS + frac * REVEAL_MS + jitter);
            birds[idx] = {
              st,
              sprite,
              startMs,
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

          if (cached) {
            // Reuse already-decoded right-sized poster sprite (0ms prep!)
            buildBird(cached.canvas, false);
            return Promise.resolve();
          }

          return loadCorsStickerImage(st.cdnUrl, st.rawUrl).then(img => {
            if (abort.cancelled) {
              if (img) img.src = "";
              return;
            }
            let sprite: HTMLCanvasElement | null = null;
            if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
              const spPx = Math.max(24, Math.min(240, Math.ceil(st.size * sx * 1.1)));
              sprite = document.createElement("canvas");
              sprite.width = spPx;
              sprite.height = spPx;
              const sctx = sprite.getContext("2d");
              if (sctx) {
                const fit = containRect(img.naturalWidth, img.naturalHeight, spPx);
                sctx.imageSmoothingEnabled = true;
                sctx.imageSmoothingQuality = "high";
                sctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
              }
              img.src = "";
            }
            buildBird(sprite, true);
          });
        }),
      );

      if (abort.cancelled) return;

      // Sort by actual jittered start time for fast linear scanning during playback
      birds.sort((a, b) => a.startMs - b.startMs);

      // 2. Prepare live output canvas + background settled layer
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) throw new Error("Canvas context unavailable");

      settledCanvas = document.createElement("canvas");
      settledCanvas.width = outW;
      settledCanvas.height = outH;
      const settledCtx = settledCanvas.getContext("2d");
      if (!settledCtx) throw new Error("Settled canvas unavailable");

      const resetPosterPlayback = () => {
        settledCtx.setTransform(sx, 0, 0, sy, 0, 0);
        settledCtx.fillStyle = "#f7f6f2";
        settledCtx.fillRect(0, 0, packed.width, packed.height);
        for (let i = 0; i < birds.length; i++) {
          birds[i].settled = false;
        }
      };
      resetPosterPlayback();

      const footerLabel = period ? `${filterLabel} · ${period}` : filterLabel;

      const drawFrame = (elapsed: number) => {
        let revealedCount = 0;

        // Stamp newly-settled birds permanently onto settledCanvas and release their sprites immediately
        for (let i = 0; i < birds.length; i++) {
          const b = birds[i];
          if (elapsed < b.startMs) break;
          revealedCount++;
          if (!b.settled && elapsed >= b.startMs + POP_MS) {
            if (b.sprite) {
              settledCtx.save();
              settledCtx.translate(b.st.x, b.st.y);
              settledCtx.rotate((b.st.rotate * Math.PI) / 180);
              settledCtx.imageSmoothingEnabled = true;
              settledCtx.imageSmoothingQuality = "high";
              settledCtx.drawImage(b.sprite, -b.st.size / 2, -b.st.size / 2, b.st.size, b.st.size);
              settledCtx.restore();
            }
            b.settled = true;
          }
        }

        // Composite settled background in 1 blit
        outCtx.setTransform(1, 0, 0, 1, 0, 0);
        outCtx.drawImage(settledCanvas!, 0, 0);

        // Draw only currently popping-in birds
        outCtx.setTransform(sx, 0, 0, sy, 0, 0);
        for (let i = 0; i < birds.length; i++) {
          const b = birds[i];
          if (elapsed < b.startMs) break;
          if (b.settled || !b.sprite) continue;
          const u = Math.max(0, Math.min(1, (elapsed - b.startMs) / POP_MS));
          const alpha = Math.min(1, u * 2.4);
          const popScale = popScaleCurve(u);
          const extraRot = (1 - easeOutCubic(u)) * 12 * b.extraRotSign;

          outCtx.save();
          outCtx.globalAlpha = alpha;
          outCtx.translate(b.st.x, b.st.y);
          outCtx.rotate(((b.st.rotate + extraRot) * Math.PI) / 180);
          outCtx.scale(popScale, popScale);
          outCtx.imageSmoothingEnabled = true;
          outCtx.imageSmoothingQuality = "high";
          outCtx.drawImage(b.sprite, -b.st.size / 2, -b.st.size / 2, b.st.size, b.st.size);
          outCtx.restore();
        }

        // Draw crisp border & live ticking species counter
        drawPosterFrameChrome(
          outCtx,
          packed.width,
          packed.height,
          packed.centerX,
          packed.centerY,
          revealedCount,
          centerSubtitle,
          footerLabel,
        );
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
        onResetForRetry: resetPosterPlayback,
      });

      if (abort.cancelled || !encoded || !encoded.blob.size) return;

      const { blob, ext } = encoded;
      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      const filename = `${safeName}_${ratioCfg.fileTag}_${isKo ? "포스터" : "poster"}.${ext}`;
      const blobUrl = URL.createObjectURL(blob);

      if (isTouchMobile) {
        const file = new File([blob], filename, { type: blob.type || `video/${ext}` });
        const exp: SavedPosterExport = { kind: "video", url: blobUrl, file, filename };
        const shared = await shareSavedExport(exp);
        if (shared) {
          URL.revokeObjectURL(blobUrl);
        } else {
          setSavedExport(prev => {
            if (prev) {
              try {
                URL.revokeObjectURL(prev.url);
              } catch {}
            }
            return exp;
          });
        }
      } else {
        triggerBlobDownload(blobUrl, filename);
      }
    } catch {
      if (!abort.cancelled) {
        alert(L("영상 저장 중 오류가 발생했습니다.", "An error occurred while saving the video."));
      }
    } finally {
      for (const sp of spritesToClean) {
        sp.width = 0;
        sp.height = 0;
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

  if (!dict) return <p className="sticker-loading">{L("스티커 목록 불러오는 중…", "Loading bird stickers…")}</p>;
  if (!matched.length) return <p className="sticker-loading">{L("매칭되는 새 스티커가 없습니다.", "No matching bird stickers found.")}</p>;

  return (
    <div className="poster-shell">
      <div className="list-content-header poster-content-header">
        <div className="poster-header-actions">
          <button
            type="button"
            className="poster-header-btn"
            disabled={Boolean(videoState)}
            onClick={() => {
              setCustomPositions(null);
              setSeed(s => s + 1);
            }}
          >
            <Shuffle size={14} />
            <span>{L("배치 섞기", "Shuffle")}</span>
          </button>
          <button
            type="button"
            className="poster-header-btn"
            disabled={saving || Boolean(videoState)}
            onClick={downloadPng}
          >
            <Download size={14} />
            <span>{saving ? L("저장 중…", "Saving…") : L("이미지 저장", "Save Image")}</span>
          </button>
          {videoState ? (
            <button type="button" className="poster-header-btn danger-ghost" onClick={cancelVideoExport}>
              <Square size={13} />
              <span>{L("취소", "Cancel")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="poster-header-btn"
              disabled={saving}
              onClick={() => setVideoModalOpen(true)}
            >
              <Film size={14} />
              <span>{L("영상 저장", "Save Video")}</span>
            </button>
          )}
        </div>

        <div ref={posterSettingsRef} className="guide-settings">
          <button
            type="button"
            className="guide-settings-trigger"
            aria-haspopup="true"
            aria-expanded={posterSettingsOpen}
            aria-label={L("포스터 설정", "Poster Settings")}
            title={L("포스터 설정", "Poster Settings")}
            onClick={() => setPosterSettingsOpen(open => !open)}
          >
            <GuideSettingsIcon />
          </button>
          {posterSettingsOpen && (
            <div className="guide-settings-menu poster-settings-menu" role="group" aria-label={L("포스터 설정", "Poster Settings")}>
              <label className="poster-settings-field">
                <span>{L("이미지 비율", "Aspect Ratio")}</span>
                <select
                  className="guide-sort-select poster-settings-select"
                  aria-label={L("포스터 설정 비율", "Poster aspect ratio")}
                  value={ratio}
                  onChange={e => setRatio(e.target.value as PosterRatioId)}
                >
                  {(Object.entries(POSTER_RATIOS) as [PosterRatioId, PosterDims][]).map(([id, cfg]) => (
                    <option key={id} value={id}>
                      {isKo ? cfg.labelKo : cfg.labelEn}
                    </option>
                  ))}
                </select>
              </label>

              <label className="poster-settings-field">
                <span className="poster-settings-field-head">
                  <span>{L("실제 크기", "Real Scale")}</span>
                  <small>{sizeWeight}%</small>
                </span>
                <input
                  type="range"
                  aria-label={L("실제 크기 반영", "Real-world size ratio")}
                  min={0}
                  max={100}
                  step={5}
                  value={sizeWeight}
                  onChange={e => setSizeWeight(Number(e.target.value))}
                />
              </label>

              <div className="poster-settings-field" role="group" aria-label={L("큰 새 배치", "Large bird placement")}>
                <span>{L("큰 새 배치", "Large Birds")}</span>
                <div className="poster-settings-segmented">
                  {POSTER_SIZE_PLACEMENTS.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={sizePlacement === opt.id}
                      onClick={() => setSizePlacement(opt.id)}
                    >
                      {isKo ? opt.labelKo : opt.labelEn}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="poster-scroll-area">
        <div className="sticker-poster-wrap">

          <div
            className="sticker-stage-outer sticker-stage-frame"
            ref={stageRef}
            data-dragging={draggingKey ? "true" : undefined}
            data-hovering={hoveredKey ? "true" : undefined}
            data-bird-preview={hint?.touch ? "active" : ""}
            style={{
              maxWidth: ratioCfg.maxPreviewWidth,
              height: Math.ceil(packed.height * scale),
            }}
            onContextMenu={e => e.preventDefault()}
            onDragStart={e => e.preventDefault()}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={cancelDrag}
            onLostPointerCapture={cancelDrag}
            onPointerLeave={handleStagePointerLeave}
          >
            <div
              className="sticker-stage"
              style={{
                width: packed.width,
                height: packed.height,
                transform: `translateX(-50%) scale(${scale})`,
              }}
            >
              <canvas
                ref={stageCanvasRef}
                className="sticker-stage-canvas"
                aria-hidden="true"
                style={{ width: packed.width, height: packed.height }}
              />

              <canvas
                ref={videoCanvasRef}
                className="poster-video-canvas"
                data-active={videoState?.phase === "record" ? "true" : undefined}
                aria-hidden="true"
                style={{ width: packed.width, height: packed.height }}
              />

              <div className="sticker-center" style={{ left: packed.centerX, top: packed.centerY }}>
                <div className="sticker-center-num">{matched.length}</div>
                <div className="sticker-center-sub">{centerSubtitle.replaceAll(" ", "")}</div>
                <div className="sticker-center-trip">{period ? `${filterLabel} · ${period}` : filterLabel}</div>
              </div>

              {loadProgress && !videoState && (
                <div className="poster-load-pill" role="status" aria-live="polite">
                  {L("불러오는 중", "Loading")} {loadProgress.loaded} / {loadProgress.total}
                </div>
              )}

              {dragGhost && (
                <DragGhostSprite
                  sprite={posterSpritesRef.current.get(dragGhost.key)?.canvas}
                  st={dragGhost.st}
                  x={dragGhost.x}
                  y={dragGhost.y}
                />
              )}
            </div>

            {videoState && (
              <div className="poster-rec-pill" role="status" aria-live="polite">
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
            )}
          </div>

          {!draggingKey && preview}
        </div>
      </div>

      {/* Video Duration Picker Modal */}
      <VideoDurationDialog
        open={videoModalOpen}
        title={L("포스터 영상 저장", "Save Poster Video")}
        speciesCount={displayStickers.length}
        durationSec={videoDurationSec}
        onDurationChange={setVideoDurationSec}
        onClose={() => setVideoModalOpen(false)}
        onStart={sec => {
          void downloadVideo(sec);
        }}
      />

      {/* Mobile / iOS PNG & Video Save & Share Modal */}
      <dialog
        ref={saveDialogRef}
        className="poster-save-dialog"
        aria-label={savedExport?.kind === "video" ? L("포스터 영상 저장", "Save Poster Video") : L("포스터 이미지 저장", "Save Poster Image")}
        onClose={closeSaveDialog}
        onClick={e => {
          if (e.target === e.currentTarget) closeSaveDialog();
        }}
      >
        {savedExport && (
          <>
            <header className="row poster-save-head">
              <h2>{savedExport.kind === "video" ? L("영상 저장", "Save Video") : L("포스터 저장", "Save Poster")}</h2>
              <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={closeSaveDialog}>
                <X size={18} />
              </button>
            </header>
            <div className="poster-save-preview">
              {savedExport.kind === "video" ? (
                <video src={savedExport.url} controls autoPlay loop muted playsInline />
              ) : (
                <img src={savedExport.url} alt={L("생성된 포스터 이미지", "Generated poster image")} />
              )}
            </div>
            <p className="poster-save-tip">
              {savedExport.kind === "video" ? (
                isKo ? (
                  <>
                    아래 <b>공유 / 사진에 저장</b> 또는 <b>파일 다운로드</b>로 영상을 저장할 수 있습니다.
                  </>
                ) : (
                  <>
                    Tap <b>Share / Save</b> or <b>Download File</b> below to save your video.
                  </>
                )
              ) : isKo ? (
                <>
                  아이폰에서는 아래 <b>공유 / 사진에 저장</b>을 누르거나, 위 이미지를 길게 눌러 <b>사진에 저장</b>하세요.
                </>
              ) : (
                <>
                  On iPhone, tap <b>Share / Save</b> below or press and hold the image to save it to Photos.
                </>
              )}
            </p>
            <div className="poster-save-actions">
              {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    const ok = await shareSavedExport(savedExport);
                    if (ok) closeSaveDialog();
                  }}
                >
                  <Share2 size={15} />
                  {L("공유 / 사진에 저장", "Share / Save")}
                </button>
              )}
              <a className="poster-save-download-btn" href={savedExport.url} download={savedExport.filename}>
                <Download size={15} />
                {L("파일 다운로드", "Download File")}
              </a>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
