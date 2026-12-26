import { useEffect, useMemo, useRef, useState } from "react";
import { Bird, Download, Shuffle, Sparkles } from "lucide-react";
import { useBirdPreview } from "./bird-preview";
import {
  getCachedSizeDict,
  loadSizeDict,
  medianSizeCm,
  sizeExponent,
  sizeWeightLabel,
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

const MASK_RES = 28;
const alphaMaskCache = new Map<string, AlphaMask>();

function extractAlphaMask(img: HTMLImageElement): AlphaMask | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = MASK_RES;
    canvas.height = MASK_RES;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, MASK_RES, MASK_RES);
    ctx.drawImage(img, 0, 0, MASK_RES, MASK_RES);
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

    // 1-cell morphological dilation to keep a clean visual margin around beaks, tails, and claws.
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

// Standard 9:16 smartphone aspect ratio (540 x 960 logical -> 1080 x 1920 Full HD PNG).
const POSTER_W = 540;
const POSTER_H = 960;
const FOOTER_BAND = 56;
const PAD = 16;
const CELL = 3;
const GRID_W = POSTER_W / CELL; // 180
const GRID_H = POSTER_H / CELL; // 320

const STICKER_TOP = PAD;
const STICKER_BOTTOM = POSTER_H - FOOTER_BAND - 8;
const CENTER_X = POSTER_W / 2;
const CENTER_Y = Math.round((STICKER_TOP + STICKER_BOTTOM) / 2);
const MAX_STICKER_PX = 330;

const MIN_GX = Math.ceil(PAD / CELL);
const MAX_GX = Math.floor((POSTER_W - PAD) / CELL);
const MIN_GY = Math.ceil(STICKER_TOP / CELL);
const MAX_GY = Math.floor(STICKER_BOTTOM / CELL);
const CENTER_GX = Math.round(CENTER_X / CELL);
const CENTER_GY = Math.round(CENTER_Y / CELL);

// Precompute 2D candidate grid covering the entire 9:16 sticker area (3-cell = 9px pitch).
const CAND_X: number[] = [];
const CAND_Y: number[] = [];
for (let gy = MIN_GY + 2; gy <= MAX_GY - 2; gy += 3) {
  for (let gx = MIN_GX + 2; gx <= MAX_GX - 2; gx += 3) {
    CAND_X.push(gx);
    CAND_Y.push(gy);
  }
}
const CAND_COUNT = CAND_X.length;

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

function stampCenterHole(occ: Uint8Array, totalCount: number) {
  const holeHalfW = totalCount > 60 ? 100 : 108;
  const holeHalfH = totalCount > 60 ? 68 : 76;
  const hgx0 = Math.max(0, Math.floor((CENTER_X - holeHalfW) / CELL));
  const hgx1 = Math.min(GRID_W - 1, Math.ceil((CENTER_X + holeHalfW) / CELL));
  const hgy0 = Math.max(0, Math.floor((CENTER_Y - holeHalfH) / CELL));
  const hgy1 = Math.min(GRID_H - 1, Math.ceil((CENTER_Y + holeHalfH) / CELL));
  const cornerR = 18 / CELL;
  for (let gy = hgy0; gy <= hgy1; gy++) {
    for (let gx = hgx0; gx <= hgx1; gx++) {
      const rx = Math.max(0, Math.abs(gx - CENTER_GX) - (holeHalfW / CELL - cornerR));
      const ry = Math.max(0, Math.abs(gy - CENTER_GY) - (holeHalfH / CELL - cornerR));
      if (rx * rx + ry * ry <= cornerR * cornerR) {
        occ[gy * GRID_W + gx] = 1;
      }
    }
  }
}

function collidesAt(occ: Uint8Array, gx: number, gy: number, offsets: number[], allowOutside = false): boolean {
  for (let k = 0; k < offsets.length; k += 2) {
    const tx = gx + offsets[k];
    const ty = gy + offsets[k + 1];
    if (tx < MIN_GX || tx > MAX_GX || ty < MIN_GY || ty > MAX_GY) {
      if (!allowOutside) return true;
      continue;
    }
    if (occ[ty * GRID_W + tx]) return true;
  }
  return false;
}

function stampOffsets(occ: Uint8Array, gx: number, gy: number, offsets: number[]) {
  for (let k = 0; k < offsets.length; k += 2) {
    const tx = gx + offsets[k];
    const ty = gy + offsets[k + 1];
    if (tx >= 0 && tx < GRID_W && ty >= 0 && ty < GRID_H) {
      occ[ty * GRID_W + tx] = 1;
    }
  }
}

function findNearestFreeCell(occ: Uint8Array, targetGX: number, targetGY: number, offsets: number[]): [number, number] | null {
  let bestGX = -1;
  let bestGY = -1;
  let bestDist2 = Number.POSITIVE_INFINITY;

  for (let idx = 0; idx < CAND_COUNT; idx++) {
    const gx = CAND_X[idx];
    const gy = CAND_Y[idx];
    const dx = gx - targetGX;
    const dy = gy - targetGY;
    const d2 = dx * dx + dy * dy;
    if (d2 >= bestDist2) continue;
    if (!collidesAt(occ, gx, gy, offsets)) {
      bestGX = gx;
      bestGY = gy;
      bestDist2 = d2;
    }
  }
  return bestGX >= 0 ? [bestGX, bestGY] : null;
}

// Local-only reflow: moves `movedKey` to `(targetX, targetY)`, leaves all non-colliding birds untouched
// at their exact base coordinates, and shifts ONLY colliding neighbor birds to their nearest open pocket.
function reflowNeighbors(
  baseStickers: PackedSticker[],
  movedKey: string,
  targetX: number,
  targetY: number,
): Record<string, { x: number; y: number }> {
  const moved = baseStickers.find(s => (s.species.key ?? s.species.name) === movedKey);
  if (!moved) {
    return Object.fromEntries(baseStickers.map(s => [s.species.key ?? s.species.name, { x: s.x, y: s.y }]));
  }

  const clampedX = Math.max(PAD + 8, Math.min(POSTER_W - PAD - 8, targetX));
  const clampedY = Math.max(STICKER_TOP + 8, Math.min(STICKER_BOTTOM - 8, targetY));
  const movedGX = Math.round(clampedX / CELL);
  const movedGY = Math.round(clampedY / CELL);

  const occ = new Uint8Array(GRID_W * GRID_H);
  stampCenterHole(occ, baseStickers.length);

  const movedOffsets = stickerOffsets(movedKey, moved.size, moved.rotate);
  stampOffsets(occ, movedGX, movedGY, movedOffsets);

  const result: Record<string, { x: number; y: number }> = {
    [movedKey]: { x: clampedX, y: clampedY },
  };

  type Other = { key: string; st: PackedSticker; gx: number; gy: number; offsets: number[] };
  const colliding: Other[] = [];

  // Pass 1: keep every bird that does NOT collide with the dragged bird at its exact pre-drag position.
  for (const st of baseStickers) {
    const key = st.species.key ?? st.species.name;
    if (key === movedKey) continue;
    const gx = Math.round(st.x / CELL);
    const gy = Math.round(st.y / CELL);
    const offsets = stickerOffsets(key, st.size, st.rotate);
    if (!collidesAt(occ, gx, gy, offsets, true)) {
      stampOffsets(occ, gx, gy, offsets);
      result[key] = { x: st.x, y: st.y };
    } else {
      colliding.push({ key, st, gx, gy, offsets });
    }
  }

  // Pass 2: reflow ONLY colliding neighbors (largest first) to their nearest non-colliding spot.
  colliding.sort((a, b) => b.st.size - a.st.size);
  for (const item of colliding) {
    const hit = findNearestFreeCell(occ, item.gx, item.gy, item.offsets);
    if (hit) {
      stampOffsets(occ, hit[0], hit[1], item.offsets);
      result[item.key] = { x: hit[0] * CELL, y: hit[1] * CELL };
    } else {
      // Fallback if poster is ultra-dense: gently push away from dragged bird while keeping inside bounds.
      const dx = item.st.x - clampedX || 1;
      const dy = item.st.y - clampedY || 1;
      const len = Math.hypot(dx, dy) || 1;
      const push = Math.max(24, (moved.size + item.st.size) * 0.35);
      const nx = Math.max(PAD + 10, Math.min(POSTER_W - PAD - 10, item.st.x + (dx / len) * push));
      const ny = Math.max(STICKER_TOP + 10, Math.min(STICKER_BOTTOM - 10, item.st.y + (dy / len) * push));
      result[item.key] = { x: nx, y: ny };
    }
  }

  return result;
}

// Rectangular 9:16 alpha-mask packing with real-world bird size scaling:
function packRectStickers(
  entries: { species: StickerSpecies; cdnUrl: string; rawUrl: string; sizeCm: number }[],
  seed: number,
  sizeWeight: number,
  maskVersion: number,
) {
  void maskVersion;
  const n = entries.length;
  if (!n) {
    return {
      stickers: [] as PackedSticker[],
      centerX: CENTER_X,
      centerY: CENTER_Y,
      width: POSTER_W,
      height: POSTER_H,
    };
  }

  const holeHalfW = n > 60 ? 100 : 108;
  const holeHalfH = n > 60 ? 68 : 76;
  const usableW = POSTER_W - PAD * 2;
  const usableH = STICKER_BOTTOM - STICKER_TOP;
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
    if (p > 0.04) {
      const diff = b.factor - a.factor;
      if (Math.abs(diff) > 0.04) return diff;
    }
    return a.ordHash - b.ordHash;
  });

  const sumF2 = ordered.reduce((acc, e) => acc + e.factor * e.factor, 0);
  const maxF = ordered.reduce((m, e) => Math.max(m, e.factor), 1);

  const A1 = 0.7548776662466927;
  const A2 = 0.5698402909980532;
  const seedOffX = (hashString(`sx#${seed}`) % 10000) / 10000;
  const seedOffY = (hashString(`sy#${seed}`) % 10000) / 10000;

  const areaScale = Math.sqrt(usableArea / (Math.max(0.01, sumF2) * 0.86));
  const maxAllowedByGiant = MAX_STICKER_PX / maxF;
  const maxAllowedUniform = p < 0.05 ? 134 : MAX_STICKER_PX;
  const initialUnitScale = Math.min(areaScale, maxAllowedByGiant, maxAllowedUniform);

  const attemptPack = (unitScale: number): { placed: PackedSticker[]; allFit: boolean } => {
    const occ = new Uint8Array(GRID_W * GRID_H);
    stampCenterHole(occ, n);

    const placed: PackedSticker[] = [];
    let allFit = true;

    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      const maskKey = entry.species.key ?? entry.species.name;
      const h = hashString(`${maskKey}#${seed}#${i}`);
      const size = Math.max(12, Math.round(unitScale * entry.factor));
      const rotate = (((h >>> 5) % 9) - 4) * 0.7;

      const offsets = stickerOffsets(maskKey, size, rotate);
      const halfSpan = size / (2 * CELL);

      const ux = (seedOffX + (i + 1) * A1) % 1;
      const uy = (seedOffY + (i + 1) * A2) % 1;
      const margin = Math.max(4, Math.ceil(halfSpan * 0.72));
      const tMinX = Math.min(CENTER_GX, MIN_GX + margin);
      const tMaxX = Math.max(CENTER_GX, MAX_GX - margin);
      const tMinY = Math.min(CENTER_GY, MIN_GY + margin);
      const tMaxY = Math.max(CENTER_GY, MAX_GY - margin);
      let targetGX = tMinX + ux * (tMaxX - tMinX);
      let targetGY = tMinY + uy * (tMaxY - tMinY);

      if (Math.abs(targetGX - CENTER_GX) < holeHalfW / CELL && Math.abs(targetGY - CENTER_GY) < holeHalfH / CELL) {
        targetGY =
          targetGY < CENTER_GY
            ? Math.max(tMinY, CENTER_GY - holeHalfH / CELL - margin * 0.75)
            : Math.min(tMaxY, CENTER_GY + holeHalfH / CELL + margin * 0.75);
      }

      const hit = findNearestFreeCell(occ, targetGX, targetGY, offsets);
      if (!hit) {
        allFit = false;
        break;
      }

      stampOffsets(occ, hit[0], hit[1], offsets);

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
    centerX: CENTER_X,
    centerY: CENTER_Y,
    width: POSTER_W,
    height: POSTER_H,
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
  isTouch: boolean;
  ready: boolean;
  moved: boolean;
  startClientX: number;
  startClientY: number;
  startItemX: number;
  startItemY: number;
  baseStickers: PackedSticker[];
  holdTimer?: number;
};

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
  const [dict, setDict] = useState<StickerDict | undefined>(() => cachedStickerDict ?? undefined);
  const [sizes, setSizes] = useState<SizeDict | undefined>(() => getCachedSizeDict() ?? undefined);
  const [seed, setSeed] = useState(1);
  const [sizeWeight, setSizeWeight] = useState(50);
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

  const visible = useMemo(
    () => (showAll ? matched : matched.slice(0, INITIAL_LIMIT)),
    [matched, showAll],
  );

  const visibleSig = useMemo(
    () => `${seed}|${sizeWeight}|${showAll}|${visible.map(v => v.species.key ?? v.species.name).join(",")}`,
    [seed, sizeWeight, showAll, visible],
  );

  // Reset manual layout overrides whenever the species list, shuffle seed, or size slider changes.
  useEffect(() => {
    setCustomPositions(null);
    setDraggingKey(null);
  }, [visibleSig]);

  const packed = useMemo(
    () => packRectStickers(visible, seed, sizeWeight, maskVersion),
    [visible, seed, sizeWeight, maskVersion],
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
    if (sess.holdTimer !== undefined) window.clearTimeout(sess.holdTimer);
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
    const isTouch = e.pointerType !== "mouse";
    const targetEl = e.currentTarget;
    const sess: DragSession = {
      key,
      pointerId: e.pointerId,
      isTouch,
      ready: !isTouch,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startItemX: st.x,
      startItemY: st.y,
      baseStickers: displayStickers.map(s => ({ ...s })),
    };

    if (isTouch) {
      sess.holdTimer = window.setTimeout(() => {
        if (dragRef.current !== sess) return;
        sess.ready = true;
        sess.moved = true;
        setDraggingKey(key);
        try {
          targetEl.setPointerCapture(sess.pointerId);
        } catch {}
      }, 180);
    }

    dragRef.current = sess;
  }

  function handleStickerPointerMove(e: React.PointerEvent<HTMLElement>) {
    const sess = dragRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;

    const dxPx = e.clientX - sess.startClientX;
    const dyPx = e.clientY - sess.startClientY;
    const dist = Math.hypot(dxPx, dyPx);

    if (!sess.ready) {
      // Touch moved before hold timer completed -> user is scrolling the page, cancel drag.
      if (dist > 8) finishDrag();
      return;
    }

    if (!sess.moved) {
      if (dist < 5) return;
      sess.moved = true;
      setDraggingKey(sess.key);
      try {
        e.currentTarget.setPointerCapture(sess.pointerId);
      } catch {}
    }

    e.preventDefault();
    const nx = sess.startItemX + dxPx / scale;
    const ny = sess.startItemY + dyPx / scale;
    const nextPositions = reflowNeighbors(sess.baseStickers, sess.key, nx, ny);
    setCustomPositions(nextPositions);
  }

  async function downloadPng() {
    if (saving || !displayStickers.length) return;
    setSaving(true);
    try {
      const exportScale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = packed.width * exportScale; // 1080
      canvas.height = packed.height * exportScale; // 1920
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
        ctx.save();
        ctx.translate(st.x, st.y);
        ctx.rotate((st.rotate * Math.PI) / 180);
        ctx.drawImage(img, -st.size / 2, -st.size / 2, st.size, st.size);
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
        ctx.fillText(line, packed.width / 2, packed.height - FOOTER_BAND + 20 + i * 15, packed.width - 36),
      );
      ctx.restore();

      const a = document.createElement("a");
      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      a.download = `${safeName}_9x16_포스터.png`;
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
    <div className="sticker-poster-wrap">
      <div className="sticker-toolbar-actions sticker-toolbar-top">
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
          <small>{sizeWeightLabel(sizeWeight)}</small>
        </label>
        <div className="poster-btn-group">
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
            {saving ? "PNG 생성 중…" : "PNG 저장 (9:16)"}
          </button>
          {matched.length > INITIAL_LIMIT && (
            <button type="button" onClick={() => setShowAll(v => !v)}>
              <Sparkles size={14} />
              {showAll ? `${INITIAL_LIMIT}종만` : `전체 ${matched.length}종`}
            </button>
          )}
        </div>
      </div>

      <p className="poster-drag-hint">새를 끌어 위치를 옮기면 주변 새만 자동으로 비켜 정렬됩니다</p>

      <div
        className="sticker-stage-outer sticker-stage-phone"
        ref={stageRef}
        data-dragging={draggingKey ? "true" : undefined}
        style={{ height: Math.ceil(packed.height * scale) }}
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
            const subEnglish = st.species.english && st.species.english !== st.species.name ? st.species.english : undefined;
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

      {!draggingKey && preview}

      <p className="bird-board-credit">
        9:16 스마트폰 배경화면 비율 (1080×1920 PNG) · 스티커:{" "}
        <a href="https://birdalbum.com/" target="_blank" rel="noopener noreferrer">Bird Album</a> /{" "}
        <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener noreferrer">huashu-bird-sticker</a> · 크기:{" "}
        <a href="https://doi.org/10.1111/ele.13898" target="_blank" rel="noopener noreferrer">AVONET</a>{" "}
        (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)
      </p>
    </div>
  );
}
