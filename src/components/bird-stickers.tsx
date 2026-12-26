import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bird, Download, Share2, Shuffle, Sparkles, X } from "lucide-react";
import { useBirdPreview } from "./bird-preview";
import {
  getCachedSizeDict,
  loadSizeDict,
  medianSizeCm,
  sizeExponent,
  speciesSizeCm,
  type SizeDict,
} from "../lib/species-sizes";
import { containRect, loadCorsStickerImage, loadThumbStickerUrl } from "../lib/sticker-loader";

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

const POSTER_SIZE_PLACEMENTS: { id: PosterSizePlacement; label: string }[] = [
  { id: "default", label: "고르게" },
  { id: "center", label: "가운데" },
  { id: "edge", label: "가장자리" },
];

type PosterDims = {
  label: string;
  width: number;
  height: number;
  maxPreviewWidth: number;
  fileTag: string;
};

// All dimensions are multiples of CELL (3) and scale 2x to crisp standard PNG resolutions.
const POSTER_RATIOS: Record<PosterRatioId, PosterDims> = {
  "9:16": { label: "9:16 (스마트폰)", width: 540, height: 960, maxPreviewWidth: 420, fileTag: "9x16" },
  "3:4": { label: "3:4 (세로)", width: 576, height: 768, maxPreviewWidth: 480, fileTag: "3x4" },
  "1:1": { label: "1:1 (정사각형)", width: 720, height: 720, maxPreviewWidth: 560, fileTag: "1x1" },
  "4:3": { label: "4:3 (가로)", width: 768, height: 576, maxPreviewWidth: 680, fileTag: "4x3" },
  "16:9": { label: "16:9 (와이드)", width: 960, height: 540, maxPreviewWidth: 780, fileTag: "16x9" },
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
  const clampedX = clampedMoved.x;
  const clampedY = clampedMoved.y;
  const movedGX = Math.round(clampedX / CELL);
  const movedGY = Math.round(clampedY / CELL);

  const occ = new Uint8Array(spec.gridW * spec.gridH);
  stampCenterHole(occ, spec, baseStickers.length);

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
    const hit = findNearestFreeCell(occ, spec, item.gx, item.gy, item.offsets);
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
      const size = Math.max(12, Math.round(unitScale * entry.factor));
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

const INITIAL_LIMIT = 240;
const ATLAS_DIM = 2048;

type AtlasSlot = {
  sx: number;
  sy: number;
};

type SpriteAtlas = {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cols: number;
  cell: number;
  slots: Map<string, AtlasSlot>;
  nextIdx: number;
};

type SavedPosterExport = {
  url: string;
  file: File;
  filename: string;
};

function atlasGridForCount(count: number): { cols: number; cell: number } {
  const n = Math.max(1, count);
  const cols = n <= 64 ? 8 : n <= 256 ? 16 : n <= 484 ? 22 : n <= 900 ? 30 : Math.ceil(Math.sqrt(n));
  const cell = Math.max(36, Math.floor(ATLAS_DIM / cols));
  return { cols, cell };
}

let cachedStickerDict: StickerDict | null = null;
let stickerDictPromise: Promise<StickerDict | null> | null = null;

export function loadStickerDict(): Promise<StickerDict | null> {
  if (cachedStickerDict) return Promise.resolve(cachedStickerDict);
  if (!stickerDictPromise) {
    stickerDictPromise = import("../data/species-stickers.json")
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
  const ref = useRef<HTMLSpanElement>(null);
  const [dict, setDict] = useState<StickerDict | null>(() => cachedStickerDict);
  const [thumbSrc, setThumbSrc] = useState<string>("");
  const [failed, setFailed] = useState(false);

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
    setThumbSrc("");
    setFailed(false);
    if (!urls) return;
    let alive = true;
    const load = () => {
      loadThumbStickerUrl(urls.cdnUrl, urls.rawUrl, 128).then(res => {
        if (!alive) return;
        if (res) setThumbSrc(res);
        else setFailed(true);
      });
    };
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        alive = false;
      };
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: "180px 0px" },
    );
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [urls?.cdnUrl, urls?.rawUrl]);

  const showImg = Boolean(thumbSrc) && !failed;
  const expandSrc = urls?.cdnUrl || thumbSrc;

  return (
    <span ref={ref} className="bird-sticker-thumb" aria-hidden={!showImg}>
      {showImg ? (
        <button
          type="button"
          aria-label={name + " 스티커 확대"}
          aria-haspopup="dialog"
          onClick={() => expand(expandSrc)}
        >
          <img
            src={thumbSrc}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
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
  moved: boolean;
  startClientX: number;
  startClientY: number;
  startItemX: number;
  startItemY: number;
  baseStickers: PackedSticker[];
};

export function BirdStickerPoster({
  items,
  title,
  period,
  filterLabel,
  mobileApp,
  centerSubtitle = "L I F E  L I S T",
  country,
  onCountryChange,
  countryOptions,
  year,
  onYearChange,
  yearOptions,
  mobileSettingsOpen = false,
  onCloseMobileSettings,
}: {
  items: StickerSpecies[];
  title: string;
  period: string;
  filterLabel: string;
  mobileApp: boolean;
  centerSubtitle?: string;
  country: string;
  onCountryChange: (code: string) => void;
  countryOptions: { code: string; label: string; count: number }[];
  year: string;
  onYearChange: (y: string) => void;
  yearOptions: [string, number][];
  mobileSettingsOpen?: boolean;
  onCloseMobileSettings?: () => void;
}) {
  const [dict, setDict] = useState<StickerDict | undefined>(() => cachedStickerDict ?? undefined);
  const [sizes, setSizes] = useState<SizeDict | undefined>(() => getCachedSizeDict() ?? undefined);
  const [seed, setSeed] = useState(1);
  const [sizeWeight, setSizeWeight] = useState(50);
  const [sizePlacement, setSizePlacement] = useState<PosterSizePlacement>("default");
  const [ratio, setRatio] = useState<PosterRatioId>("9:16");
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedExport, setSavedExport] = useState<SavedPosterExport | null>(null);
  const saveDialogRef = useRef<HTMLDialogElement>(null);
  const { events, preview } = useBirdPreview();
  const [maskVersion, setMaskVersion] = useState(0);
  const [atlasTick, setAtlasTick] = useState(0);
  const [customPositions, setCustomPositions] = useState<Record<string, { x: number; y: number }> | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const suppressClickKey = useRef<string | null>(null);
  const repackTimer = useRef<number | undefined>(undefined);
  const drawRafRef = useRef<number | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement>(null);
  const atlasRef = useRef<SpriteAtlas | null>(null);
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
    return () => {
      window.clearTimeout(repackTimer.current);
      if (drawRafRef.current !== undefined) window.cancelAnimationFrame(drawRafRef.current);
    };
  }, [dict, sizes]);

  // Free GPU canvas backing stores promptly on unmount (critical for iOS Safari Jetsam).
  useEffect(() => {
    return () => {
      const atlas = atlasRef.current;
      if (atlas) {
        atlas.canvas.width = 0;
        atlas.canvas.height = 0;
        atlas.slots.clear();
        atlasRef.current = null;
      }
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

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ratio]);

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

  const visible = useMemo(
    () => (showAll ? matched : matched.slice(0, INITIAL_LIMIT)),
    [matched, showAll],
  );

  const visibleSig = useMemo(
    () =>
      `${seed}|${sizeWeight}|${sizePlacement}|${ratio}|${showAll}|${visible.map(v => v.species.key ?? v.species.name).join(",")}`,
    [seed, sizeWeight, sizePlacement, ratio, showAll, visible],
  );

  useEffect(() => {
    setCustomPositions(null);
    setDraggingKey(null);
    setHoveredKey(null);
  }, [visibleSig]);

  const packed = useMemo(
    () => packRectStickers(visible, spec, seed, sizeWeight, sizePlacement, maskVersion),
    [visible, spec, seed, sizeWeight, sizePlacement, maskVersion],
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

  const scheduleRepack = useCallback((count: number) => {
    window.clearTimeout(repackTimer.current);
    const delay = count > 180 ? 520 : 220;
    repackTimer.current = window.setTimeout(() => setMaskVersion(v => v + 1), delay);
  }, []);

  // Stream-load visible stickers into a single reusable 2048x2048 sprite atlas canvas.
  // Each full-resolution Image is released immediately after blitting + alpha-mask extraction,
  // keeping GPU memory ~24MB even with 400-1000+ species on iOS Safari.
  useEffect(() => {
    if (!visible.length) return;
    let alive = true;
    const { cols, cell } = atlasGridForCount(visible.length);

    let atlas = atlasRef.current;
    if (!atlas) {
      const canvas = document.createElement("canvas");
      canvas.width = cols * cell;
      canvas.height = cols * cell;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      atlas = { canvas, ctx, cols, cell, slots: new Map(), nextIdx: 0 };
      atlasRef.current = atlas;
    } else if (atlas.cols !== cols || atlas.cell !== cell || atlas.nextIdx + visible.length > atlas.cols * atlas.cols) {
      const targetDim = cols * cell;
      if (atlas.canvas.width !== targetDim || atlas.canvas.height !== targetDim) {
        atlas.canvas.width = targetDim;
        atlas.canvas.height = targetDim;
      } else {
        atlas.ctx.clearRect(0, 0, targetDim, targetDim);
      }
      atlas.cols = cols;
      atlas.cell = cell;
      atlas.slots.clear();
      atlas.nextIdx = 0;
    }

    const toLoad: { key: string; cdnUrl: string; rawUrl: string }[] = [];
    const seen = new Set<string>();
    for (const v of visible) {
      const key = v.species.key ?? v.species.name;
      if (seen.has(key) || atlas.slots.has(key)) continue;
      seen.add(key);
      toLoad.push({ key, cdnUrl: v.cdnUrl, rawUrl: v.rawUrl });
    }

    if (!toLoad.length) {
      setAtlasTick(t => t + 1);
      return;
    }

    let pendingRedraw = false;
    const bumpDraw = () => {
      if (pendingRedraw || !alive) return;
      pendingRedraw = true;
      drawRafRef.current = window.requestAnimationFrame(() => {
        pendingRedraw = false;
        if (alive) setAtlasTick(t => t + 1);
      });
    };

    const currentAtlas = atlas;
    const capacity = currentAtlas.cols * currentAtlas.cols;

    for (const item of toLoad) {
      loadCorsStickerImage(item.cdnUrl, item.rawUrl).then(img => {
        if (!alive || !img) {
          if (img) img.src = "";
          return;
        }
        if (atlasRef.current !== currentAtlas || currentAtlas.slots.has(item.key)) {
          img.src = "";
          return;
        }
        if (!alphaMaskCache.has(item.key)) {
          const mask = extractAlphaMask(img);
          if (mask) {
            alphaMaskCache.set(item.key, mask);
            scheduleRepack(visible.length);
          }
        }
        if (currentAtlas.nextIdx < capacity) {
          const idx = currentAtlas.nextIdx++;
          const col = idx % currentAtlas.cols;
          const row = Math.floor(idx / currentAtlas.cols);
          const sx = col * currentAtlas.cell;
          const sy = row * currentAtlas.cell;
          const fit = containRect(img.naturalWidth, img.naturalHeight, currentAtlas.cell);
          currentAtlas.ctx.clearRect(sx, sy, currentAtlas.cell, currentAtlas.cell);
          currentAtlas.ctx.drawImage(img, sx + fit.x, sy + fit.y, fit.w, fit.h);
          currentAtlas.slots.set(item.key, { sx, sy });
          bumpDraw();
        }
        // Release decoded full-resolution bitmap immediately.
        img.src = "";
      });
    }

    return () => {
      alive = false;
    };
  }, [visible, scheduleRepack]);

  // Draw the entire poster onto a single crisp hardware-accelerated canvas.
  useEffect(() => {
    const canvas = stageCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const targetW = Math.round(packed.width * dpr);
    const targetH = Math.round(packed.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#f7f6f2";
    ctx.fillRect(0, 0, packed.width, packed.height);

    const atlas = atlasRef.current;
    if (!atlas) return;

    let topSticker: PackedSticker | null = null;
    let topMode: "drag" | "hover" | null = null;

    for (const st of displayStickers) {
      const key = st.species.key ?? st.species.name;
      if (key === draggingKey) {
        topSticker = st;
        topMode = "drag";
        continue;
      }
      if (!draggingKey && key === hoveredKey) {
        topSticker = st;
        topMode = "hover";
        continue;
      }
      const slot = atlas.slots.get(key);
      if (!slot) continue;
      ctx.save();
      ctx.translate(st.x, st.y);
      ctx.rotate((st.rotate * Math.PI) / 180);
      ctx.drawImage(atlas.canvas, slot.sx, slot.sy, atlas.cell, atlas.cell, -st.size / 2, -st.size / 2, st.size, st.size);
      ctx.restore();
    }

    if (topSticker) {
      const key = topSticker.species.key ?? topSticker.species.name;
      const slot = atlas.slots.get(key);
      if (slot) {
        const boost = topMode === "drag" ? 1.14 : 1.1;
        const sz = topSticker.size * boost;
        ctx.save();
        ctx.translate(topSticker.x, topSticker.y);
        if (topMode === "drag") {
          ctx.shadowColor = "rgba(15, 34, 48, 0.28)";
          ctx.shadowBlur = 14;
          ctx.shadowOffsetY = 7;
        }
        ctx.drawImage(atlas.canvas, slot.sx, slot.sy, atlas.cell, atlas.cell, -sz / 2, -sz / 2, sz, sz);
        ctx.restore();
      }
    }
  }, [displayStickers, packed.width, packed.height, atlasTick, draggingKey, hoveredKey]);

  function finishDrag(e?: React.PointerEvent<HTMLElement>) {
    const sess = dragRef.current;
    if (!sess) return;
    if (sess.moved) {
      suppressClickKey.current = sess.key;
      window.setTimeout(() => {
        if (suppressClickKey.current === sess.key) suppressClickKey.current = null;
      }, 250);
    }
    if (e) {
      try {
        if (e.currentTarget.hasPointerCapture(sess.pointerId)) {
          e.currentTarget.releasePointerCapture(sess.pointerId);
        }
      } catch {}
    }
    dragRef.current = null;
    setDraggingKey(null);
  }

  function handleStickerPointerDown(e: React.PointerEvent<HTMLElement>, st: PackedSticker, key: string) {
    if (!e.isPrimary || e.button !== 0) return;
    const sess: DragSession = {
      key,
      pointerId: e.pointerId,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startItemX: st.x,
      startItemY: st.y,
      baseStickers: displayStickers.map(s => ({ ...s })),
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    dragRef.current = sess;
  }

  function handleStickerPointerMove(e: React.PointerEvent<HTMLElement>) {
    const sess = dragRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;

    const dxPx = e.clientX - sess.startClientX;
    const dyPx = e.clientY - sess.startClientY;
    const dist = Math.hypot(dxPx, dyPx);

    if (!sess.moved) {
      if (dist < 4) return;
      sess.moved = true;
      setDraggingKey(sess.key);
    }

    e.preventDefault();
    const nx = sess.startItemX + dxPx / scale;
    const ny = sess.startItemY + dyPx / scale;
    const nextPositions = reflowNeighbors(sess.baseStickers, spec, sess.key, nx, ny);
    setCustomPositions(nextPositions);
  }

  async function shareSavedExport(exp: SavedPosterExport): Promise<boolean> {
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
    try {
      if (typeof navigator.canShare === "function" && !navigator.canShare({ files: [exp.file] })) {
        return false;
      }
      await navigator.share({ files: [exp.file], title: exp.filename });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return true;
      }
      return false;
    }
  }

  async function downloadPng() {
    if (saving || !displayStickers.length) return;
    setSaving(true);
    let exportCanvas: HTMLCanvasElement | null = null;
    try {
      const exportScale = 2;
      exportCanvas = document.createElement("canvas");
      exportCanvas.width = packed.width * exportScale;
      exportCanvas.height = packed.height * exportScale;
      const ctx = exportCanvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.scale(exportScale, exportScale);

      ctx.fillStyle = "#f7f6f2";
      ctx.fillRect(0, 0, packed.width, packed.height);

      ctx.strokeStyle = "#e4e1d8";
      ctx.lineWidth = 1.25;
      ctx.strokeRect(10, 10, packed.width - 20, packed.height - 20);

      const atlas = atlasRef.current;
      // Draw in small sequential chunks so at most 6 full-res images exist in memory at once.
      const CHUNK = 6;
      for (let start = 0; start < displayStickers.length; start += CHUNK) {
        const slice = displayStickers.slice(start, start + CHUNK);
        const fetched = await Promise.all(
          slice.map(async st => {
            const key = st.species.key ?? st.species.name;
            const slot = atlas?.slots.get(key);
            if (atlas && slot && st.size * exportScale <= atlas.cell * 1.15) {
              return { st, slot, img: null as HTMLImageElement | null };
            }
            const img = await loadCorsStickerImage(st.cdnUrl, st.rawUrl);
            return { st, slot, img };
          }),
        );

        for (const { st, slot, img } of fetched) {
          if (img) {
            const fit = containRect(img.naturalWidth, img.naturalHeight, st.size);
            ctx.save();
            ctx.translate(st.x, st.y);
            ctx.rotate((st.rotate * Math.PI) / 180);
            ctx.drawImage(img, -st.size / 2 + fit.x, -st.size / 2 + fit.y, fit.w, fit.h);
            ctx.restore();
            img.src = "";
          } else if (atlas && slot) {
            ctx.save();
            ctx.translate(st.x, st.y);
            ctx.rotate((st.rotate * Math.PI) / 180);
            ctx.drawImage(
              atlas.canvas,
              slot.sx,
              slot.sy,
              atlas.cell,
              atlas.cell,
              -st.size / 2,
              -st.size / 2,
              st.size,
              st.size,
            );
            ctx.restore();
          }
        }
      }

      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#1a1d24";
      ctx.font = "800 58px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillText(String(visible.length), packed.centerX, packed.centerY - 14);
      ctx.font = "600 13px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#5c636e";
      ctx.fillText(centerSubtitle, packed.centerX, packed.centerY + 23);
      ctx.font = "500 11px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#818891";
      const label = period ? `${filterLabel} · ${period}` : filterLabel;
      ctx.fillText(label.length > 32 ? label.slice(0, 31) + "…" : label, packed.centerX, packed.centerY + 43);
      ctx.restore();

      const blob = await new Promise<Blob | null>(resolve => exportCanvas!.toBlob(b => resolve(b), "image/png"));
      // Release export canvas backing store immediately before sharing/downloading.
      exportCanvas.width = 0;
      exportCanvas.height = 0;
      exportCanvas = null;

      if (!blob) throw new Error("PNG 인코딩 실패");

      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      const filename = `${safeName}_${ratioCfg.fileTag}_포스터.png`;
      const blobUrl = URL.createObjectURL(blob);
      const isTouchMobile =
        mobileApp || (typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));

      if (isTouchMobile) {
        const file = new File([blob], filename, { type: "image/png" });
        const exp: SavedPosterExport = { url: blobUrl, file, filename };
        // Try native Share Sheet immediately if user gesture is still active;
        // if expired or unsupported (common on iOS Safari after async loads), show save modal.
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
      alert("PNG 포스터 저장 중 오류가 발생했습니다.");
    } finally {
      if (exportCanvas) {
        exportCanvas.width = 0;
        exportCanvas.height = 0;
      }
      setSaving(false);
    }
  }

  if (!dict) return <p className="sticker-loading">스티커 목록 불러오는 중…</p>;
  if (!matched.length) return <p className="sticker-loading">매칭되는 새 스티커가 없습니다.</p>;

  return (
    <div className="poster-shell">
      <div className="poster-scroll-area">
        <div className="sticker-poster-wrap">
          <div className="sticker-toolbar-actions sticker-toolbar-top poster-desktop-controls">
            <label className="poster-size-slider">
              <span>실제 크기</span>
              <input
                type="range"
                aria-label="실제 크기 반영"
                min={0}
                max={100}
                step={5}
                value={sizeWeight}
                onChange={e => setSizeWeight(Number(e.target.value))}
              />
            </label>

            <div className="poster-placement-control" role="group" aria-label="큰 새 배치">
              <span>큰 새</span>
              <div className="poster-placement-group">
                {POSTER_SIZE_PLACEMENTS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={sizePlacement === opt.id}
                    onClick={() => setSizePlacement(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <select
              className="poster-ratio-select"
              aria-label="이미지 비율"
              value={ratio}
              onChange={e => setRatio(e.target.value as PosterRatioId)}
            >
              {(Object.entries(POSTER_RATIOS) as [PosterRatioId, PosterDims][]).map(([id, cfg]) => (
                <option key={id} value={id}>
                  {cfg.label}
                </option>
              ))}
            </select>
          </div>

          <div
            className="sticker-stage-outer sticker-stage-frame"
            ref={stageRef}
            data-dragging={draggingKey ? "true" : undefined}
            style={{
              maxWidth: ratioCfg.maxPreviewWidth,
              height: Math.ceil(packed.height * scale),
            }}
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

              <div className="sticker-center" style={{ left: packed.centerX, top: packed.centerY }}>
                <div className="sticker-center-num">{visible.length}</div>
                <div className="sticker-center-sub">{centerSubtitle.replaceAll(" ", "")}</div>
                <div className="sticker-center-trip">{period ? `${filterLabel} · ${period}` : filterLabel}</div>
              </div>

              {displayStickers.map(st => {
                const key = st.species.key ?? st.species.name;
                const isDragging = draggingKey === key;
                const subEnglish =
                  st.species.english && st.species.english !== st.species.name ? st.species.english : undefined;
                const label = [
                  st.species.name,
                  subEnglish,
                  st.species.scientific,
                  st.species.sizeCm != null ? `약 ${st.species.sizeCm}cm` : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const style = {
                  left: st.x - st.size / 2,
                  top: st.y - st.size / 2,
                  width: st.size,
                  height: st.size,
                } as React.CSSProperties;
                const previewEv = events(st.species);
                const commonProps = {
                  className: "sticker-item sticker-hitbox",
                  style,
                  "aria-label": label,
                  "data-dragging": isDragging ? "true" : undefined,
                  "data-bird-preview": previewEv["data-bird-preview"],
                  draggable: false,
                  onDragStart: (e: React.DragEvent) => e.preventDefault(),
                  onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
                  onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
                    previewEv.onPointerDown(e);
                    handleStickerPointerDown(e, st, key);
                  },
                  onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
                    if (!draggingKey) previewEv.onPointerMove(e);
                    handleStickerPointerMove(e);
                  },
                  onPointerUp: (e: React.PointerEvent<HTMLElement>) => finishDrag(e),
                  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => finishDrag(e),
                  onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
                    if (!draggingKey) {
                      if (e.pointerType === "mouse") setHoveredKey(key);
                      previewEv.onPointerEnter(e);
                    }
                  },
                  onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
                    if (!draggingKey) {
                      setHoveredKey(prev => (prev === key ? null : prev));
                      previewEv.onPointerLeave(e);
                    }
                  },
                  onClick: (e: React.MouseEvent) => {
                    if (suppressClickKey.current === key) {
                      e.preventDefault();
                      e.stopPropagation();
                      suppressClickKey.current = null;
                      return;
                    }
                    previewEv.onClick(e);
                  },
                };
                return st.species.url ? (
                  <a
                    key={key}
                    href={st.species.url}
                    target={mobileApp ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    {...commonProps}
                  />
                ) : (
                  <div key={key} {...commonProps} />
                );
              })}
            </div>
          </div>

          <div className="sticker-toolbar-actions sticker-toolbar-bottom">
            <button
              type="button"
              className="board-shuffle"
              onClick={() => {
                setCustomPositions(null);
                setSeed(s => s + 1);
              }}
            >
              <Shuffle size={14} />배치 섞기
            </button>
            <button type="button" className="primary" disabled={saving} onClick={downloadPng}>
              <Download size={14} />
              {saving ? "저장 중…" : "저장"}
            </button>
            {matched.length > INITIAL_LIMIT && (
              <button type="button" onClick={() => setShowAll(v => !v)}>
                <Sparkles size={14} />
                {showAll ? `${INITIAL_LIMIT}종만` : `전체 ${matched.length}종`}
              </button>
            )}
          </div>

          {!draggingKey && preview}
        </div>
      </div>

      {/* Mobile / iOS PNG Save & Share Modal */}
      <dialog
        ref={saveDialogRef}
        className="poster-save-dialog"
        aria-label="포스터 이미지 저장"
        onClose={closeSaveDialog}
        onClick={e => {
          if (e.target === e.currentTarget) closeSaveDialog();
        }}
      >
        {savedExport && (
          <>
            <header className="row poster-save-head">
              <h2>포스터 저장</h2>
              <button type="button" className="plain" aria-label="닫기" onClick={closeSaveDialog}>
                <X size={18} />
              </button>
            </header>
            <div className="poster-save-preview">
              <img src={savedExport.url} alt="생성된 포스터 이미지" />
            </div>
            <p className="poster-save-tip">
              아이폰에서는 아래 <b>공유 / 사진에 저장</b>을 누르거나, 위 이미지를 길게 눌러 <b>사진에 저장</b>하세요.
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
                  <Share2 size={15} />공유 / 사진에 저장
                </button>
              )}
              <a className="poster-save-download-btn" href={savedExport.url} download={savedExport.filename}>
                <Download size={15} />파일 다운로드
              </a>
            </div>
          </>
        )}
      </dialog>

      {/* Mobile bottom-half live settings dock */}
      {mobileSettingsOpen && (
        <div className="mobile-bottom-sheet" role="region" aria-label="포스터 설정">
          <header>
            <strong>포스터 설정</strong>
            <button type="button" className="plain" aria-label="닫기" onClick={onCloseMobileSettings}>
              <X size={16} />
            </button>
          </header>
          <div className="mobile-bottom-sheet-body">
            <div className="settings-select-grid">
              {countryOptions.length > 0 && (
                <label className="settings-field">
                  <span>국가</span>
                  <select
                    aria-label="포스터 설정 국가"
                    value={country}
                    onChange={e => onCountryChange(e.target.value)}
                  >
                    <option value="">전세계 · {countryOptions.length}개국</option>
                    {countryOptions.map(o => (
                      <option key={o.code} value={o.code}>
                        {o.label} · {o.count}종
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {yearOptions.length > 0 && (
                <label className="settings-field">
                  <span>연도</span>
                  <select aria-label="포스터 설정 연도" value={year} onChange={e => onYearChange(e.target.value)}>
                    <option value="">모든 연도</option>
                    {yearOptions.map(([y, cnt]) => (
                      <option key={y} value={y}>
                        {y}년 · {cnt}종
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="settings-field settings-field-full">
                <span>이미지 비율</span>
                <select
                  aria-label="포스터 설정 비율"
                  value={ratio}
                  onChange={e => setRatio(e.target.value as PosterRatioId)}
                >
                  {(Object.entries(POSTER_RATIOS) as [PosterRatioId, PosterDims][]).map(([id, cfg]) => (
                    <option key={id} value={id}>
                      {cfg.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="settings-group-block">
              <label className="settings-slider-row settings-slider-compact">
                <span>실제 크기</span>
                <input
                  type="range"
                  aria-label="포스터 설정 실제 크기"
                  min={0}
                  max={100}
                  step={5}
                  value={sizeWeight}
                  onChange={e => setSizeWeight(Number(e.target.value))}
                />
              </label>

              <div className="settings-segmented-row" role="group" aria-label="포스터 설정 큰 새 배치">
                <span>큰 새 배치</span>
                <div className="settings-segmented-group">
                  {POSTER_SIZE_PLACEMENTS.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={sizePlacement === opt.id}
                      onClick={() => setSizePlacement(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
