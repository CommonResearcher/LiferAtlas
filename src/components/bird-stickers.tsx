import { useEffect, useMemo, useRef, useState } from "react";
import { Bird, Download, Shuffle, Sparkles, X } from "lucide-react";
import { useBirdPreview } from "./bird-preview";
import {
  getCachedSizeDict,
  loadSizeDict,
  medianSizeCm,
  sizeExponent,
  speciesSizeCm,
  type SizeDict,
} from "../lib/species-sizes";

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

function containRect(natW: number, natH: number, boxSize: number): { x: number; y: number; w: number; h: number } {
  if (natW <= 0 || natH <= 0) {
    return { x: 0, y: 0, w: boxSize, h: boxSize };
  }
  const s = Math.min(boxSize / natW, boxSize / natH);
  const w = natW * s;
  const h = natH * s;
  return {
    x: (boxSize - w) / 2,
    y: (boxSize - h) / 2,
    w,
    h,
  };
}

function extractAlphaMask(img: HTMLImageElement): AlphaMask | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = MASK_RES;
    canvas.height = MASK_RES;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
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

const FOOTER_BAND = 52;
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
};

const gridSpecCache = new Map<string, GridSpec>();

function getGridSpec(width: number, height: number): GridSpec {
  const cacheKey = `${width}x${height}`;
  const hit = gridSpecCache.get(cacheKey);
  if (hit) return hit;

  const gridW = Math.round(width / CELL);
  const gridH = Math.round(height / CELL);
  const stickerTop = PAD;
  const stickerBottom = height - FOOTER_BAND - 8;
  const centerX = width / 2;
  const centerY = Math.round((stickerTop + stickerBottom) / 2);
  const minGX = Math.ceil(PAD / CELL);
  const maxGX = Math.floor((width - PAD) / CELL);
  const minGY = Math.ceil(stickerTop / CELL);
  const maxGY = Math.floor(stickerBottom / CELL);
  const centerGX = Math.round(centerX / CELL);
  const centerGY = Math.round(centerY / CELL);

  const candX: number[] = [];
  const candY: number[] = [];
  for (let gy = minGY + 2; gy <= maxGY - 2; gy += 3) {
    for (let gx = minGX + 2; gx <= maxGX - 2; gx += 3) {
      candX.push(gx);
      candY.push(gy);
    }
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
  for (let idx = 0; idx < count; idx++) {
    const gx = spec.candX[idx];
    const gy = spec.candY[idx];
    const dx = gx - targetGX;
    const dy = gy - targetGY;
    let score = Math.sqrt(dx * dx + dy * dy);
    if (mode === "center") {
      const cdx = gx - spec.centerGX;
      const cdy = gy - spec.centerGY;
      score += weight * Math.sqrt(cdx * cdx + cdy * cdy);
    } else {
      const edgeDist = Math.min(gx - spec.minGX, spec.maxGX - gx, gy - spec.minGY, spec.maxGY - gy);
      score += weight * edgeDist;
    }
    if (score >= bestScore) continue;
    if (!collidesAt(occ, spec, gx, gy, offsets)) {
      bestGX = gx;
      bestGY = gy;
      bestScore = score;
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
        const rTarget = sizePlacement === "center" ? Math.sqrt(areaMid) : Math.sqrt(Math.max(0, 1 - areaMid));

        const rdx = perimX - spec.centerGX;
        const rdy = perimY - spec.centerGY;
        const holeGX = holeHalfW / CELL + margin * 0.55;
        const holeGY = holeHalfH / CELL + margin * 0.55;
        const tx = Math.abs(rdx) > 1e-3 ? holeGX / Math.abs(rdx) : Number.POSITIVE_INFINITY;
        const ty = Math.abs(rdy) > 1e-3 ? holeGY / Math.abs(rdy) : Number.POSITIVE_INFINITY;
        const effR = Math.min(1, Math.max(rTarget, Math.min(tx, ty)));

        targetGX = spec.centerGX + rdx * effR;
        targetGY = spec.centerGY + rdy * effR;

        if (sizePlacement === "center") {
          if (areaMid < 0.65) {
            const t = 1 - areaMid / 0.65;
            radialBias = { mode: "center", weight: 0.35 + t * 0.95 };
          } else {
            const t = (areaMid - 0.65) / 0.35;
            radialBias = { mode: "edge", weight: t * 0.65 };
          }
        } else {
          if (areaMid < 0.72) {
            const t = 1 - areaMid / 0.72;
            radialBias = { mode: "edge", weight: 0.35 + t * 1.3 };
          } else {
            const t = (areaMid - 0.72) / 0.28;
            radialBias = { mode: "center", weight: 0.55 + t * 1.1 };
          }
        }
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

function loadCorsImage(cdnUrl: string, rawUrl: string): Promise<HTMLImageElement | null> {
  const tryLoad = (url: string) =>
    new Promise<HTMLImageElement | null>(resolve => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  return tryLoad(cdnUrl).then(img => img ?? tryLoad(rawUrl));
}

const INITIAL_LIMIT = 240;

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
  const [dict, setDict] = useState<StickerDict | null>(() => cachedStickerDict);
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
  const src = urls ? (stage === 0 ? urls.cdnUrl : stage === 1 ? urls.rawUrl : "") : "";

  return (
    <span className="bird-sticker-thumb" aria-hidden={!src}>
      {src ? (
        <button
          type="button"
          aria-label={name + " 스티커 확대"}
          aria-haspopup="dialog"
          onClick={() => expand(src)}
        >
          <img
            src={src}
            alt=""
            loading="lazy"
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
  const { events, preview } = useBirdPreview();
  const [fallbackSet, setFallbackSet] = useState<Record<string, true>>({});
  const [hiddenSet, setHiddenSet] = useState<Record<string, true>>({});
  const [maskVersion, setMaskVersion] = useState(0);
  const [customPositions, setCustomPositions] = useState<Record<string, { x: number; y: number }> | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const suppressClickKey = useRef<string | null>(null);
  const repackTimer = useRef<number | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);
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
    return () => window.clearTimeout(repackTimer.current);
  }, [dict, sizes]);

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

  function scheduleRepack() {
    window.clearTimeout(repackTimer.current);
    repackTimer.current = window.setTimeout(() => setMaskVersion(v => v + 1), 180);
  }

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

  async function downloadPng() {
    if (saving || !displayStickers.length) return;
    setSaving(true);
    try {
      const exportScale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = packed.width * exportScale;
      canvas.height = packed.height * exportScale;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(exportScale, exportScale);

      ctx.fillStyle = "#f7f6f2";
      ctx.fillRect(0, 0, packed.width, packed.height);

      ctx.strokeStyle = "#e4e1d8";
      ctx.lineWidth = 1.25;
      ctx.strokeRect(10, 10, packed.width - 20, packed.height - 20);

      const loaded = new Array<HTMLImageElement | null>(displayStickers.length).fill(null);
      let idx = 0;
      const workers = Array.from({ length: 8 }, async () => {
        while (idx < displayStickers.length) {
          const i = idx++;
          const st = displayStickers[i];
          loaded[i] = await loadCorsImage(st.cdnUrl, st.rawUrl);
        }
      });
      await Promise.all(workers);

      for (let i = 0; i < displayStickers.length; i++) {
        const st = displayStickers[i];
        const img = loaded[i];
        if (!img) continue;
        const fit = containRect(img.naturalWidth, img.naturalHeight, st.size);
        ctx.save();
        ctx.translate(st.x, st.y);
        ctx.rotate((st.rotate * Math.PI) / 180);
        ctx.drawImage(img, -st.size / 2 + fit.x, -st.size / 2 + fit.y, fit.w, fit.h);
        ctx.restore();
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

      ctx.save();
      ctx.strokeStyle = "#e6e3da";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(22, packed.height - FOOTER_BAND + 2);
      ctx.lineTo(packed.width - 22, packed.height - FOOTER_BAND + 2);
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "500 9px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#6e685c";
      const footer = [
        `${title} · Bird Album / huashu-bird-sticker · AVONET (CC BY 4.0)`,
        "eBird / Cornell Lab과 무관한 비공식 도구 · 브라우저 로컬 처리",
      ];
      footer.forEach((line, i) =>
        ctx.fillText(line, packed.width / 2, packed.height - FOOTER_BAND + 18 + i * 14, packed.width - 36),
      );
      ctx.restore();

      const a = document.createElement("a");
      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      a.download = `${safeName}_${ratioCfg.fileTag}_포스터.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
    } catch {
      alert("PNG 포스터 저장 중 오류가 발생했습니다.");
    } finally {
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
              <div className="sticker-center" style={{ left: packed.centerX, top: packed.centerY }}>
                <div className="sticker-center-num">{visible.length}</div>
                <div className="sticker-center-sub">{centerSubtitle.replaceAll(" ", "")}</div>
                <div className="sticker-center-trip">{period ? `${filterLabel} · ${period}` : filterLabel}</div>
              </div>

              {displayStickers.map(st => {
                const key = st.species.key ?? st.species.name;
                if (hiddenSet[key]) return null;
                const isDragging = draggingKey === key;
                const src = fallbackSet[key] ? st.rawUrl : st.cdnUrl;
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
                  "--rot": `${st.rotate}deg`,
                } as React.CSSProperties;
                const previewEv = events(st.species);
                const commonProps = {
                  className: "sticker-item",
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
                    if (!draggingKey) previewEv.onPointerEnter(e);
                  },
                  onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
                    if (!draggingKey) previewEv.onPointerLeave(e);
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
                const img = (
                  <img
                    src={src}
                    alt={st.species.name}
                    loading="lazy"
                    crossOrigin="anonymous"
                    draggable={false}
                    onLoad={e => {
                      if (!alphaMaskCache.has(key)) {
                        const mask = extractAlphaMask(e.currentTarget);
                        if (mask) {
                          alphaMaskCache.set(key, mask);
                          scheduleRepack();
                        }
                      }
                    }}
                    onError={() => {
                      if (!fallbackSet[key]) setFallbackSet(prev => ({ ...prev, [key]: true }));
                      else setHiddenSet(prev => ({ ...prev, [key]: true }));
                    }}
                  />
                );
                return st.species.url ? (
                  <a
                    key={key}
                    href={st.species.url}
                    target={mobileApp ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    {...commonProps}
                  >
                    {img}
                  </a>
                ) : (
                  <div key={key} {...commonProps}>
                    {img}
                  </div>
                );
              })}

              <div className="sticker-stage-footer">
                <span>{title} · Bird Album / huashu-bird-sticker · AVONET (CC BY 4.0)</span>
                <span>eBird 비공식 도구 · 브라우저 로컬 처리</span>
              </div>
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
