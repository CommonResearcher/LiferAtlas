import { motionHeading, drawMotionIcon, type MotionIcon } from "./route-motion";
import {
  buildTileUrl,
  disposeCorsTile,
  loadCorsTile,
  MAP_STYLES,
  type CorsTileImage,
  type MapStyleId,
} from "./map-styles";
import type { RouteEvent, RoutePoint } from "./route-engine";
import {
  clampMercLat,
  easeEventProgress,
  latToMercY,
  lonToMercX,
  type CameraState,
  type PlaybackPlan,
} from "./route-playback";
import type { VideoAbortHandle } from "./video-export";

export type Vec3 = [number, number, number];

export type GlobeBasis = {
  camLat: number;
  camLon: number;
  camD: number;
  width: number;
  height: number;
  tanX: number;
  tanY: number;
  F: Vec3;
  R: Vec3;
  U: Vec3;
  C: Vec3;
};

export type GlobeDotItem = {
  lat: number;
  lon: number;
  radius: number;
  color: string;
  strokeColor?: string;
  strokeWidth?: number;
  haloColor?: string;
  haloRadius?: number;
  haloAlpha?: number;
};

export type GlobePulseItem = {
  lat: number;
  lon: number;
  radius: number;
  color: string;
  alpha: number;
  lineWidth?: number;
};

export type GlobeArcItem = {
  motionIcon?: MotionIcon;
  id?: string;
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  isAir: boolean;
  color: string;
  progress: number;
  done: boolean;
  isFinale?: boolean;
  isSelected?: boolean;
  showHead?: boolean;
};

export type DetailPatch = {
  key: string;
  winKey: string;
  targetCount: number;
  canvas: HTMLCanvasElement;
  mx0: number;
  my0: number;
  spanX: number;
  spanY: number;
  z: number;
};

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const FOV_Y_DEG = 42;
const TAN_Y = Math.tan((FOV_Y_DEG * 0.5) * DEG);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-8) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function geoToVec3(latDeg: number, lonDeg: number): Vec3 {
  const phi = latDeg * DEG;
  const lam = lonDeg * DEG;
  const cp = Math.cos(phi);
  return [cp * Math.sin(lam), Math.sin(phi), cp * Math.cos(lam)];
}

export function buildGlobeBasis(
  camLat: number,
  camLon: number,
  camD: number,
  width: number,
  height: number,
): GlobeBasis {
  const safeLat = clamp(camLat, -85, 85);
  const safeLon = normalizeLon(camLon);
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const tanY = TAN_Y;
  const tanX = tanY * (safeW / safeH);
  const F = geoToVec3(safeLat, safeLon);
  const R = norm3(cross3([0, 1, 0], F));
  const U = cross3(F, R);
  const C: Vec3 = [F[0] * camD, F[1] * camD, F[2] * camD];
  return { camLat: safeLat, camLon: safeLon, camD, width: safeW, height: safeH, tanX, tanY, F, R, U, C };
}

export function zoomToGlobeDistance(zoom: number, lat: number, width: number, height: number): number {
  const tanY = TAN_Y;
  const tanX = tanY * (Math.max(1, width) / Math.max(1, height));
  const minTan = Math.min(tanX, tanY);
  const maxD = Math.sqrt(1 + 1 / Math.pow(0.86 * minTan, 2));
  const halfAng =
    (180 / (256 * Math.pow(2, zoom))) * 2 * Math.PI * Math.max(0.25, Math.cos(clamp(lat, -85, 85) * DEG));
  const rawD = 1 + halfAng / Math.max(0.08, tanX);
  return clamp(rawD, 1.0025, maxD);
}

export function globeDistanceToApproxZoom(camD: number, lat: number, width: number, height: number): number {
  const tanY = TAN_Y;
  const tanX = tanY * (Math.max(1, width) / Math.max(1, height));
  const halfAng = Math.max(0.0002, (camD - 1) * Math.max(0.08, tanX));
  const cosLat = Math.max(0.25, Math.cos(clamp(lat, -85, 85) * DEG));
  const worldRatio = (360 * Math.PI * cosLat) / (256 * halfAng);
  return clamp(Math.log2(worldRatio), 0.5, 13.0);
}

export function projectGlobe3D(p: Vec3, basis: GlobeBasis): { sx: number; sy: number; visible: boolean } {
  const vx = p[0] - basis.C[0];
  const vy = p[1] - basis.C[1];
  const vz = p[2] - basis.C[2];
  const depth = -(vx * basis.F[0] + vy * basis.F[1] + vz * basis.F[2]);
  if (depth <= 1e-4) return { sx: 0, sy: 0, visible: false };

  const rSq = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
  let visible = true;
  if (rSq <= 1.001) {
    visible = dot3(p, basis.F) >= 1 / basis.camD - 0.004;
  } else {
    const lenSq = vx * vx + vy * vy + vz * vz;
    if (lenSq > 1e-8) {
      const cDotV = basis.C[0] * vx + basis.C[1] * vy + basis.C[2] * vz;
      const tClosest = clamp(-cDotV / lenSq, 0, 1);
      if (tClosest < 0.999) {
        const qx = basis.C[0] + tClosest * vx;
        const qy = basis.C[1] + tClosest * vy;
        const qz = basis.C[2] + tClosest * vz;
        if (qx * qx + qy * qy + qz * qz < 0.996) visible = false;
      }
    }
  }

  const ndcX = (vx * basis.R[0] + vy * basis.R[1] + vz * basis.R[2]) / (depth * basis.tanX);
  const ndcY = (vx * basis.U[0] + vy * basis.U[1] + vz * basis.U[2]) / (depth * basis.tanY);
  const sx = (ndcX * 0.5 + 0.5) * basis.width;
  const sy = (0.5 - ndcY * 0.5) * basis.height;
  return { sx, sy, visible };
}

export function unprojectGlobeScreen(
  sx: number,
  sy: number,
  width: number,
  height: number,
  basis: GlobeBasis,
): { lat: number; lon: number } | null {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const ndcX = (sx / safeW) * 2 - 1;
  const ndcY = 1 - (sy / safeH) * 2;
  const dx = -basis.F[0] + basis.R[0] * ndcX * basis.tanX + basis.U[0] * ndcY * basis.tanY;
  const dy = -basis.F[1] + basis.R[1] * ndcX * basis.tanX + basis.U[1] * ndcY * basis.tanY;
  const dz = -basis.F[2] + basis.R[2] * ndcX * basis.tanX + basis.U[2] * ndcY * basis.tanY;
  const rd = norm3([dx, dy, dz]);
  const b = dot3(basis.C, rd);
  const c = basis.camD * basis.camD - 1;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t <= 0) return null;
  const hp: Vec3 = [basis.C[0] + t * rd[0], basis.C[1] + t * rd[1], basis.C[2] + t * rd[2]];
  const lat = Math.asin(clamp(hp[1], -1, 1)) * RAD;
  const lon = Math.atan2(hp[0], hp[2]) * RAD;
  return { lat, lon };
}

export function buildGlobeArc3D(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  isAir: boolean,
  surface = false,
): Vec3[] {
  const a = geoToVec3(fromLat, fromLon);
  const b = geoToVec3(toLat, toLon);
  const cosO = clamp(dot3(a, b), -1, 1);
  const omega = Math.acos(cosO);
  if (omega < 1e-4) return [];

  const sinO = Math.sin(omega);
  const rawSide = cross3(a, b);
  const side = Math.hypot(rawSide[0], rawSide[1], rawSide[2]) > 1e-6 ? norm3(rawSide) : norm3(cross3(a, [0, 1, 0]));
  const steps = clamp(Math.round(omega * 48), 24, 96);
  const maxAlt = surface ? 0 : Math.min(0.28, Math.pow(omega, 1.15) * 0.13 + (isAir ? 0.014 : 0.0025));
  const maxBend = surface ? 0 : Math.min(0.08, omega * 0.14);

  const out: Vec3[] = new Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let px: number;
    let py: number;
    let pz: number;
    if (sinO < 1e-4) {
      px = a[0] + (b[0] - a[0]) * t;
      py = a[1] + (b[1] - a[1]) * t;
      pz = a[2] + (b[2] - a[2]) * t;
    } else {
      const w0 = Math.sin((1 - t) * omega) / sinO;
      const w1 = Math.sin(t * omega) / sinO;
      px = a[0] * w0 + b[0] * w1;
      py = a[1] * w0 + b[1] * w1;
      pz = a[2] * w0 + b[2] * w1;
    }
    const s = Math.sin(Math.PI * t);
    const latBend = s * maxBend;
    const alt = Math.pow(Math.max(0, s), 1.3) * maxAlt;
    const bent = norm3([px + side[0] * latBend, py + side[1] * latBend, pz + side[2] * latBend]);
    const r = 1 + alt;
    out[i] = [bent[0] * r, bent[1] * r, bent[2] * r];
  }
  return out;
}

export function slicePoints3D(pts: Vec3[], progress: number): { pts: Vec3[]; head: Vec3 } {
  if (!pts.length) return { pts: [], head: [0, 0, 1] };
  if (pts.length === 1 || progress <= 0) return { pts: [pts[0]], head: pts[0] };
  if (progress >= 1) return { pts, head: pts[pts.length - 1] };
  const totalSegs = pts.length - 1;
  const exact = progress * totalSegs;
  const lastFull = Math.floor(exact);
  const frac = exact - lastFull;
  const sub = pts.slice(0, lastFull + 1);
  const a = pts[lastFull];
  const b = pts[Math.min(totalSegs, lastFull + 1)];
  const head: Vec3 = [
    a[0] + (b[0] - a[0]) * frac,
    a[1] + (b[1] - a[1]) * frac,
    a[2] + (b[2] - a[2]) * frac,
  ];
  if (frac > 1e-4) sub.push(head);
  return { pts: sub, head };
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

export class GlobeTileStore {
  private cache = new Map<string, CorsTileImage>();
  private inFlight = new Map<string, Promise<CorsTileImage | null>>();
  private baseCanvas = document.createElement("canvas");
  private baseVersion = "";
  private baseReady = false;
  private detailCanvas = document.createElement("canvas");
  private detailPatch: DetailPatch | null = null;
  private preloadedHdOffset = 1.15;
  private loadingBaseKey = "";
  private loadingDetailKey = "";
  private disposed = false;

  getBaseCanvas(): HTMLCanvasElement | null {
    return this.baseReady ? this.baseCanvas : null;
  }

  getBaseVersion(): string {
    return this.baseVersion;
  }

  getCachedTile(mapStyle: MapStyleId, z: number, x: number, y: number): CorsTileImage | undefined {
    const n = Math.pow(2, z);
    const wx = ((x % n) + n) % n;
    return this.cache.get(`${mapStyle}/${z}/${wx}/${y}`);
  }

  getDetailPatch(mapStyle: MapStyleId, zoom: number): DetailPatch | null {
    if (zoom < 1.9 || !this.detailPatch) return null;
    if (!this.detailPatch.key.startsWith(`${mapStyle}|`)) return null;
    return this.detailPatch;
  }

  private fetchTile(
    mapStyle: MapStyleId,
    z: number,
    x: number,
    y: number,
    opts?: { forceReload?: boolean; isCancelled?: () => boolean },
  ): Promise<CorsTileImage | null> {
    const n = Math.pow(2, z);
    const wx = ((x % n) + n) % n;
    if (y < 0 || y >= n) return Promise.resolve(null);
    const key = `${mapStyle}/${z}/${wx}/${y}`;
    const hit = this.cache.get(key);
    if (hit) return Promise.resolve(hit);
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const cfg = MAP_STYLES[mapStyle];
    const url = buildTileUrl(cfg, z, wx, y);
    const fallbackUrl = buildTileUrl(MAP_STYLES.blank, Math.min(z, MAP_STYLES.blank.maxZoom), wx, y);
    const forceReload = Boolean(opts?.forceReload);
    const isCancelled = () => this.disposed || Boolean(opts?.isCancelled?.());
    const p = (async () => {
      const img =
        (await loadCorsTile(url, { retries: forceReload ? 1 : 2, forceReload, isCancelled })) ??
        (mapStyle !== "blank" && !isCancelled()
          ? await loadCorsTile(fallbackUrl, { retries: 1, forceReload: true, isCancelled })
          : null);
      this.inFlight.delete(key);
      if (isCancelled()) {
        disposeCorsTile(img);
        return null;
      }
      if (img) this.cache.set(key, img);
      return img;
    })();
    this.inFlight.set(key, p);
    return p;
  }

  private composeBase(mapStyle: MapStyleId, z: number, sizePx: number, fallbackZ?: number): number {
    this.baseCanvas.width = sizePx;
    this.baseCanvas.height = sizePx;
    const ctx = this.baseCanvas.getContext("2d");
    if (!ctx) return 0;
    const isDark = Boolean(MAP_STYLES[mapStyle].isDark);
    ctx.fillStyle = isDark ? "#08111e" : "#1e3a5f";
    ctx.fillRect(0, 0, sizePx, sizePx);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    let drawn = 0;
    const drawZoom = (zoom: number) => {
      const n = Math.pow(2, zoom);
      const tilePx = sizePx / n;
      for (let ty = 0; ty < n; ty++) {
        for (let tx = 0; tx < n; tx++) {
          const img = this.cache.get(`${mapStyle}/${zoom}/${tx}/${ty}`);
          if (img) {
            ctx.drawImage(img, tx * tilePx, ty * tilePx, tilePx + 0.5, tilePx + 0.5);
            drawn++;
          }
        }
      }
    };
    if (fallbackZ !== undefined && fallbackZ > 0 && fallbackZ < z) {
      drawZoom(fallbackZ);
    }
    drawZoom(z);
    if (drawn > 0) {
      this.baseReady = true;
      this.baseVersion = `${mapStyle}|z${z}|${Date.now()}`;
    }
    return drawn;
  }

  ensureBaseTiles(mapStyle: MapStyleId, onUpdate: () => void): void {
    const key = `${mapStyle}|base`;
    if (this.baseVersion.startsWith(`${mapStyle}|z3|`)) return;
    if (this.loadingBaseKey === key) return;
    this.loadingBaseKey = key;

    const maxNative = MAP_STYLES[mapStyle].maxNativeZoom ?? MAP_STYLES[mapStyle].maxZoom;
    const zFast = Math.max(1, Math.min(2, maxNative));
    const zHi = Math.max(zFast, Math.min(3, maxNative));

    void (async () => {
      try {
        // Immediate z=2 base (16 tiles -> 1024x1024)
        const nFast = Math.pow(2, zFast);
        const fastTasks: (() => Promise<void>)[] = [];
        for (let ty = 0; ty < nFast; ty++) {
          for (let tx = 0; tx < nFast; tx++) {
            fastTasks.push(async () => {
              await this.fetchTile(mapStyle, zFast, tx, ty);
            });
          }
        }
        await runWithConcurrency(fastTasks, 12);
        if (this.disposed || this.loadingBaseKey !== key) return;
        this.composeBase(mapStyle, zFast, 1024);
        onUpdate();

        // Upgrade to z=3 base (64 tiles -> 2048x2048)
        if (zHi > zFast) {
          const nHi = Math.pow(2, zHi);
          const hiTasks: (() => Promise<void>)[] = [];
          for (let ty = 0; ty < nHi; ty++) {
            for (let tx = 0; tx < nHi; tx++) {
              hiTasks.push(async () => {
                await this.fetchTile(mapStyle, zHi, tx, ty);
              });
            }
          }
          await runWithConcurrency(hiTasks, 12);
          if (this.disposed || this.loadingBaseKey !== key) return;
          this.composeBase(mapStyle, zHi, 2048, zFast);
          onUpdate();
        }
      } finally {
        if (this.loadingBaseKey === key) this.loadingBaseKey = "";
      }
    })();
  }

  private computeDetailWindow(
    mapStyle: MapStyleId,
    camLat: number,
    camLon: number,
    zoom: number,
    capZ = 12,
    hdOffset = 1.15,
  ) {
    const maxNative = MAP_STYLES[mapStyle].maxNativeZoom ?? MAP_STYLES[mapStyle].maxZoom;
    // Target crisp 1.15x-2.2x Retina/HD sharpness with a tight dynamic grid sized to actual 9:16 coverage
    const detailZ = clamp(Math.floor(zoom + hdOffset), 4, Math.min(capZ, maxNative));
    const n = Math.pow(2, detailZ);
    const scalePow = Math.pow(2, Math.max(0, detailZ - zoom));
    const gridX = Math.min(n, clamp(Math.ceil(1.45 * scalePow) + 1, 3, 5));
    const gridY = Math.min(n, clamp(Math.ceil(2.55 * scalePow) + 1, 4, 8));
    const cMx = lonToMercX(normalizeLon(camLon));
    const cMy = latToMercY(clampMercLat(camLat));
    const tx0 = Math.floor(cMx * n - gridX / 2);
    const ty0 = clamp(Math.floor(cMy * n - gridY / 2), 0, Math.max(0, n - gridY));
    const wrapTx0 = ((tx0 % n) + n) % n;
    return {
      detailZ,
      n,
      gridX,
      gridY,
      wrapTx0,
      ty0,
      mx0: wrapTx0 / n,
      my0: ty0 / n,
      spanX: gridX / n,
      spanY: gridY / n,
      key: `${mapStyle}|${detailZ}|${wrapTx0}|${ty0}|${gridX}x${gridY}`,
    };
  }

  private composeDetail(
    mapStyle: MapStyleId,
    win: ReturnType<GlobeTileStore["computeDetailWindow"]>,
    size = 2048,
  ): boolean {
    // Power-of-two textures allow mipmaps on WebGL 1. Only moving previews
    // request the smaller patch; a paused preview and the encoder use 2048.
    const wPx = size;
    const hPx = size;
    let drawn = 0;
    if (this.detailCanvas.width !== wPx) this.detailCanvas.width = wPx;
    if (this.detailCanvas.height !== hPx) this.detailCanvas.height = hPx;
    const ctx = this.detailCanvas.getContext("2d");
    if (!ctx) return false;
    ctx.clearRect(0, 0, wPx, hPx);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // Layer any cached coarser zoom tiles underneath first so a partially-loaded or flight frame never drops to z=3
    const drawLayerAtZoom = (z: number) => {
      const nZ = Math.pow(2, z);
      const scaleX = nZ / win.n;
      const scaleY = nZ / win.n;
      const xStart = Math.floor(win.wrapTx0 * scaleX);
      const xEnd = Math.floor((win.wrapTx0 + win.gridX - 1e-6) * scaleX);
      const yStart = Math.max(0, Math.floor(win.ty0 * scaleY));
      const yEnd = Math.min(nZ - 1, Math.floor((win.ty0 + win.gridY - 1e-6) * scaleY));
      let layerDrawn = 0;
      for (let ty = yStart; ty <= yEnd; ty++) {
        for (let tx = xStart; tx <= xEnd; tx++) {
          const wx = ((tx % nZ) + nZ) % nZ;
          const img = this.cache.get(`${mapStyle}/${z}/${wx}/${ty}`);
          if (!img) continue;
          const u0 = (tx / nZ - win.mx0) / win.spanX;
          const u1 = ((tx + 1) / nZ - win.mx0) / win.spanX;
          const v0 = (ty / nZ - win.my0) / win.spanY;
          const v1 = ((ty + 1) / nZ - win.my0) / win.spanY;
          const dx = u0 * wPx;
          const dy = v0 * hPx;
          const dw = (u1 - u0) * wPx + 0.8;
          const dh = (v1 - v0) * hPx + 0.8;
          ctx.drawImage(img, dx, dy, dw, dh);
          layerDrawn++;
        }
      }
      return layerDrawn;
    };

    // Fully cached opaque tiles already cover the patch.
    if (this.countCachedTargetTiles(mapStyle, win) < win.gridX * win.gridY) {
      for (let z = 4; z < win.detailZ; z++) drawn += drawLayerAtZoom(z);
    }

    const tilePxX = wPx / win.gridX;
    const tilePxY = hPx / win.gridY;
    let targetDrawn = 0;
    for (let dy = 0; dy < win.gridY; dy++) {
      for (let dx = 0; dx < win.gridX; dx++) {
        const tx = (win.wrapTx0 + dx) % win.n;
        const ty = win.ty0 + dy;
        const img = this.cache.get(`${mapStyle}/${win.detailZ}/${tx}/${ty}`);
        if (img) {
          ctx.drawImage(img, dx * tilePxX, dy * tilePxY, tilePxX + 0.8, tilePxY + 0.8);
          targetDrawn++;
          drawn++;
        }
      }
    }
    if (drawn > 0) {
      this.detailPatch = {
        key: `${win.key}|t${targetDrawn}|a${drawn}|s${size}`,
        winKey: win.key,
        targetCount: targetDrawn,
        canvas: this.detailCanvas,
        mx0: win.mx0,
        my0: win.my0,
        spanX: win.spanX,
        spanY: win.spanY,
        z: win.detailZ,
      };
      return true;
    }
    return false;
  }

  private countCachedTargetTiles(
    mapStyle: MapStyleId,
    win: ReturnType<GlobeTileStore["computeDetailWindow"]>,
  ): number {
    let cachedCount = 0;
    for (let dy = 0; dy < win.gridY; dy++) {
      for (let dx = 0; dx < win.gridX; dx++) {
        const tx = (win.wrapTx0 + dx) % win.n;
        const ty = win.ty0 + dy;
        if (this.cache.has(`${mapStyle}/${win.detailZ}/${tx}/${ty}`)) cachedCount++;
      }
    }
    return cachedCount;
  }

  ensureDetailTiles(
    mapStyle: MapStyleId,
    camLat: number,
    camLon: number,
    zoom: number,
    onUpdate: () => void,
  ): DetailPatch | null {
    if (zoom < 1.9) return null;
    const win = this.computeDetailWindow(mapStyle, camLat, camLon, zoom);
    const fullCount = win.gridX * win.gridY;
    const cachedCount = this.countCachedTargetTiles(mapStyle, win);

    if (cachedCount === fullCount) {
      if (!this.detailPatch || this.detailCanvas.width !== 2048 || this.detailPatch.winKey !== win.key || this.detailPatch.targetCount !== cachedCount) {
        this.composeDetail(mapStyle, win);
      }
      return this.detailPatch;
    }

    // Immediately composite whatever coarser/partial tiles we already have so the screen never stays on z=3
    if (!this.detailPatch || this.detailCanvas.width !== 2048 || this.detailPatch.winKey !== win.key || this.detailPatch.targetCount !== cachedCount) {
      this.composeDetail(mapStyle, win);
    }

    if (this.loadingDetailKey !== win.key) {
      this.loadingDetailKey = win.key;
      void (async () => {
        try {
          const tasks: (() => Promise<void>)[] = [];
          let finished = 0;
          for (let dy = 0; dy < win.gridY; dy++) {
            for (let dx = 0; dx < win.gridX; dx++) {
              const tx = (win.wrapTx0 + dx) % win.n;
              const ty = win.ty0 + dy;
              tasks.push(async () => {
                await this.fetchTile(mapStyle, win.detailZ, tx, ty);
                finished++;
                if (!this.disposed && this.loadingDetailKey === win.key && finished % 8 === 0) {
                  if (this.composeDetail(mapStyle, win)) onUpdate();
                }
              });
            }
          }
          await runWithConcurrency(tasks, 8);
          if (this.disposed) return;
          if (this.loadingDetailKey === win.key && this.composeDetail(mapStyle, win)) {
            onUpdate();
          }
        } finally {
          if (this.loadingDetailKey === win.key) this.loadingDetailKey = "";
        }
      })();
    }

    return this.detailPatch && this.detailPatch.key.startsWith(`${mapStyle}|`) ? this.detailPatch : null;
  }

  prepareSyncDetailForCamera(
    mapStyle: MapStyleId,
    camLat: number,
    camLon: number,
    zoom: number,
    capZ = 12,
    movingPreview = false,
  ): DetailPatch | null {
    if (zoom < 1.9) return null;
    const win = this.computeDetailWindow(mapStyle, camLat, camLon, zoom, capZ, this.preloadedHdOffset);
    const cachedCount = this.countCachedTargetTiles(mapStyle, win);
    const size = movingPreview ? 1024 : 2048;
    if (this.detailPatch && this.detailCanvas.width === size && this.detailPatch.winKey === win.key && this.detailPatch.targetCount === cachedCount) {
      return this.detailPatch;
    }
    // Only return a patch if it actually covers the requested window (never return stale patch from another region!)
    const ok = this.composeDetail(mapStyle, win, size);
    return ok ? this.detailPatch : null;
  }

  async preloadForPlan(
    mapStyle: MapStyleId,
    plan: PlaybackPlan,
    abort: VideoAbortHandle,
    onProgress: (pct: number) => void,
    isTouchMobile = false,
    extraOverviewTiles?: { z: number; x: number; y: number }[],
  ): Promise<number> {
    const maxNative = MAP_STYLES[mapStyle].maxNativeZoom ?? MAP_STYLES[mapStyle].maxZoom;
    const baseZ = Math.max(1, Math.min(3, maxNative));
    const fallbackBaseZ = baseZ >= 3 ? 2 : 0;

    // Identify steady scene cameras (where routes draw locally) vs moving flight frames
    const steadyCams: { lat: number; lon: number; zoom: number }[] = [];
    const seenSteady = new Set<string>();
    const transitCams: { lat: number; lon: number; zoom: number }[] = [];
    for (let i = 0; i < plan.samples.length; i++) {
      const baseCam = plan.samples[i];
      const prev = i > 0 ? plan.samples[i - 1] : baseCam;
      const next = i < plan.samples.length - 1 ? plan.samples[i + 1] : baseCam;
      const isSteady =
        Math.abs(baseCam.zoom - prev.zoom) < 0.02 &&
        Math.abs(baseCam.zoom - next.zoom) < 0.02 &&
        Math.abs(baseCam.lat - prev.lat) < 0.02 &&
        Math.abs(baseCam.pacLon - prev.pacLon) < 0.02;
      const gCam = sampleGlobeCameraFromPlan(plan, i * plan.sampleStepMs, 720, 1280, baseCam);
      if (isSteady) {
        const sk = `${gCam.camLat.toFixed(2)}|${gCam.camLon.toFixed(2)}|${gCam.zoom.toFixed(2)}`;
        if (!seenSteady.has(sk)) {
          seenSteady.add(sk);
          steadyCams.push({ lat: gCam.camLat, lon: gCam.camLon, zoom: gCam.zoom });
        }
      } else if (i % 3 === 0) {
        transitCams.push({ lat: gCam.camLat, lon: gCam.camLon, zoom: gCam.zoom });
      }
    }

    const collectNeeded = (capZ: number, hdOffset: number, transitCapZ: number) => {
      const needed = new Map<string, { z: number; x: number; y: number }>();
      const addFullZoom = (z: number) => {
        const n = Math.pow(2, z);
        for (let ty = 0; ty < n; ty++) {
          for (let tx = 0; tx < n; tx++) {
            needed.set(`${z}/${tx}/${ty}`, { z, x: tx, y: ty });
          }
        }
      };
      if (fallbackBaseZ > 0) addFullZoom(fallbackBaseZ);
      addFullZoom(baseZ);

      if (extraOverviewTiles) {
        for (const t of extraOverviewTiles) {
          const n = Math.pow(2, t.z);
          const wx = ((t.x % n) + n) % n;
          if (t.y >= 0 && t.y < n) {
            needed.set(`${t.z}/${wx}/${t.y}`, { z: t.z, x: wx, y: t.y });
          }
        }
      }

      const addDetailCam = (lat: number, lon: number, zoom: number, zoomCap: number, offset: number) => {
        if (zoom < 1.9) return;
        const win = this.computeDetailWindow(mapStyle, lat, lon, zoom, zoomCap, offset);
        for (let dy = 0; dy < win.gridY; dy++) {
          for (let dx = 0; dx < win.gridX; dx++) {
            const tx = (win.wrapTx0 + dx) % win.n;
            const ty = win.ty0 + dy;
            needed.set(`${win.detailZ}/${tx}/${ty}`, { z: win.detailZ, x: tx, y: ty });
          }
        }
      };

      // Priority 1: Full-HD tiles for every steady birding scene (up to z=12 even on 25+ scene global trips!)
      for (const c of steadyCams) {
        addDetailCam(c.lat, c.lon, c.zoom, capZ, hdOffset);
      }
      addDetailCam(plan.overview.lat, plan.overview.pacLon, plan.overview.zoom, capZ, hdOffset);

      // Priority 2: Crisp tiles along departure -> destination flights
      if (transitCapZ >= 4) {
        for (const c of transitCams) {
          addDetailCam(c.lat, c.lon, c.zoom, Math.min(transitCapZ, capZ), 0.5);
        }
      }
      return needed;
    };

    const maxTileBudget = isTouchMobile ? 760 : 1200;
    const cap12 = Math.min(12, maxNative);
    const ladder: [number, number, number][] = [
      [1.15, cap12, 6],
      [1.0, cap12, 5],
      [0.75, cap12, 4],
      [0.55, Math.min(11, maxNative), 4],
      [0.35, Math.min(10, maxNative), 0],
    ];
    let detailCapZ = cap12;
    let usedHdOffset = 1.15;
    let needed = collectNeeded(cap12, 1.15, 6);
    for (const [offset, cap, trCap] of ladder) {
      usedHdOffset = offset;
      detailCapZ = cap;
      needed = collectNeeded(cap, offset, trCap);
      if (needed.size <= maxTileBudget) break;
    }
    this.preloadedHdOffset = usedHdOffset;

    const entries = [...needed.values()];
    const total = Math.max(1, entries.length);
    let loaded = 0;
    const failed: { z: number; x: number; y: number }[] = [];
    const concurrency = isTouchMobile ? 8 : 12;

    const tasks = entries.map(t => async () => {
      if (abort.cancelled) return;
      const img = await this.fetchTile(mapStyle, t.z, t.x, t.y, {
        isCancelled: () => abort.cancelled,
      });
      if (!img && !abort.cancelled) failed.push(t);
      loaded++;
      onProgress(Math.min(95, Math.round((loaded / total) * 95)));
    });
    await runWithConcurrency(tasks, concurrency);

    // Second-pass reload retry for any tiles that dropped on mobile networks
    if (!abort.cancelled && failed.length > 0) {
      let retried = 0;
      const retryTasks = failed.map(t => async () => {
        if (abort.cancelled) return;
        await this.fetchTile(mapStyle, t.z, t.x, t.y, {
          forceReload: true,
          isCancelled: () => abort.cancelled,
        });
        retried++;
        onProgress(95 + Math.round((retried / failed.length) * 5));
      });
      await runWithConcurrency(retryTasks, 4);
    }

    if (!abort.cancelled) {
      this.detailPatch = null;
      onProgress(100);
      const baseDrawn = this.composeBase(
        mapStyle,
        baseZ,
        baseZ >= 3 ? 2048 : 1024,
        fallbackBaseZ || undefined,
      );
      if (baseDrawn === 0) {
        throw new Error("Globe map tiles failed to load");
      }
    }
    return detailCapZ;
  }

  dispose() {
    this.disposed = true;
    for (const img of this.cache.values()) disposeCorsTile(img);
    this.cache.clear();
    this.inFlight.clear();
    this.baseCanvas.width = 0;
    this.baseCanvas.height = 0;
    this.detailCanvas.width = 0;
    this.detailCanvas.height = 0;
    this.detailPatch = null;
  }
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
varying vec2 vNdc;

uniform vec3 uCamF;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform float uCamD;
uniform float uTanX;
uniform float uTanY;
uniform sampler2D uBaseTex;
uniform sampler2D uDetailTex;
uniform vec4 uDetailBounds;
uniform float uDetailValid;
uniform float uIsDark;

const float PI = 3.14159265359;
const float MAX_MERC_LAT = 1.4844222297;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 C = uCamF * uCamD;
  vec3 rd = normalize(-uCamF + uCamR * (vNdc.x * uTanX) + uCamU * (vNdc.y * uTanY));
  float b = dot(C, rd);
  float c = uCamD * uCamD - 1.0;
  float disc = b * b - c;

  if (disc < 0.0) {
    // Space backdrop
    float radial = length(vNdc);
    vec3 bg = mix(vec3(0.025, 0.048, 0.088), vec3(0.008, 0.015, 0.032), clamp(radial * 0.72, 0.0, 1.0));
    if (uIsDark < 0.5) {
      bg = mix(vec3(0.075, 0.135, 0.22), vec3(0.025, 0.052, 0.10), clamp(radial * 0.8, 0.0, 1.0));
    }

    // Subtle crisp stars
    vec2 sUv = floor((vNdc + 1.5) * 140.0);
    float star = hash21(sUv);
    if (star > 0.9965) {
      float twinkle = (star - 0.9965) / 0.0035;
      bg += vec3(0.75, 0.85, 1.0) * twinkle * (uIsDark > 0.5 ? 0.52 : 0.30);
    }

    // Outer atmosphere halo around silhouette
    float sinLimb = 1.0 / max(1.0001, uCamD);
    float raySin = sqrt(max(0.0, 1.0 - min(1.0, b * b / (uCamD * uCamD))));
    float distLimb = max(0.0, raySin - sinLimb);
    float halo = exp(-distLimb * 34.0);
    vec3 haloCol = uIsDark > 0.5 ? vec3(0.22, 0.52, 0.92) : vec3(0.38, 0.68, 0.98);
    bg += haloCol * halo * (uIsDark > 0.5 ? 0.42 : 0.50);

    gl_FragColor = vec4(bg, 1.0);
    return;
  }

  float t = -b - sqrt(disc);
  vec3 hp = normalize(C + t * rd);
  float lat = asin(clamp(hp.y, -1.0, 1.0));
  float lon = atan(hp.x, hp.z);

  float mx = (lon / PI + 1.0) * 0.5;
  float latClamped = clamp(lat, -MAX_MERC_LAT, MAX_MERC_LAT);
  float my = (1.0 - log(tan(latClamped) + 1.0 / cos(latClamped)) / PI) * 0.5;

  vec3 col = texture2D(uBaseTex, vec2(mx, my)).rgb;

  // Detail tile overlay with antimeridian-safe wrapping & edge feathering
  if (uDetailValid > 0.5) {
    float dx = fract(mx - uDetailBounds.x);
    float du = dx / uDetailBounds.z;
    float dv = (my - uDetailBounds.y) / uDetailBounds.w;
    if (du >= 0.0 && du <= 1.0 && dv >= 0.0 && dv <= 1.0) {
      vec4 dSample = texture2D(uDetailTex, vec2(du, dv));
      float edge = min(min(du, 1.0 - du), min(dv, 1.0 - dv));
      float feather = smoothstep(0.0, 0.08, edge) * dSample.a;
      col = mix(col, dSample.rgb, feather);
    }
  }

  // Smooth polar cap blend beyond Mercator ±85.05°
  float absLat = abs(lat);
  if (absLat > 1.445) {
    float capT = smoothstep(1.445, 1.545, absLat);
    vec3 poleCol = uIsDark > 0.5 ? vec3(0.09, 0.14, 0.22) : vec3(0.84, 0.89, 0.94);
    col = mix(col, poleCol, capT * 0.88);
  }

  // Dark satellite tone adjustment matching 2D darkSatellite style
  if (uIsDark > 0.5) {
    col *= 0.50;
    col = (col - 0.5) * 1.12 + 0.5;
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(luma), col, 0.72);
    col = clamp(col, 0.0, 1.0);
    col = mix(col, vec3(0.02, 0.043, 0.086), 0.18);
  }

  // Gentle spherical limb shading + inner Fresnel atmosphere glow
  float ndv = clamp(dot(hp, -rd), 0.0, 1.0);
  float limbShade = mix(0.62, 1.04, pow(ndv, 0.45));
  col *= limbShade;

  float fresnel = pow(1.0 - ndv, 3.2);
  vec3 atmoCol = uIsDark > 0.5 ? vec3(0.24, 0.58, 0.98) : vec3(0.46, 0.74, 1.0);
  col += atmoCol * fresnel * (uIsDark > 0.5 ? 0.50 : 0.42);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export class GlobeRenderer {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private baseTex: WebGLTexture | null = null;
  private detailTex: WebGLTexture | null = null;
  private lastSphereKey = "";
  private uploadedBaseVersion = "";
  private uploadedDetailKey = "";
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private arcCache = new Map<string, Vec3[]>();
  private ok = false;

  constructor() {
    this.glCanvas = document.createElement("canvas");
    const gl = this.glCanvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    });
    if (!gl) return;
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }
    this.program = prog;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.quadBuf = buf;

    const posLoc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const names = [
      "uCamF",
      "uCamR",
      "uCamU",
      "uCamD",
      "uTanX",
      "uTanY",
      "uBaseTex",
      "uDetailTex",
      "uDetailBounds",
      "uDetailValid",
      "uIsDark",
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(prog, n);
    }

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);

    const makeTex = (wrapS: number) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([10, 22, 40, 255]),
      );
      gl.generateMipmap(gl.TEXTURE_2D);
      return tex;
    };
    this.baseTex = makeTex(gl.REPEAT);
    this.detailTex = makeTex(gl.CLAMP_TO_EDGE);
    this.ok = true;
  }

  isAvailable(): boolean {
    return this.ok;
  }

  private getArcPoints(arc: GlobeArcItem): Vec3[] {
    // Inserting a stop can change the origin without changing the event ID.
    const surface = arc.motionIcon === "ship";
    const key = `${arc.fromLat},${arc.fromLon}|${arc.toLat},${arc.toLon}|${arc.isAir}|${surface}`;
    const hit = this.arcCache.get(key);
    if (hit) return hit;
    const pts = buildGlobeArc3D(arc.fromLat, arc.fromLon, arc.toLat, arc.toLon, arc.isAir, surface);
    if (this.arcCache.size > 4000) this.arcCache.clear();
    this.arcCache.set(key, pts);
    return pts;
  }

  renderFrame(
    outCtx: CanvasRenderingContext2D,
    width: number,
    height: number,
    opts: {
      camLat: number;
      camLon: number;
      camD: number;
      isDark: boolean;
      baseCanvas: HTMLCanvasElement | null;
      baseVersion: string;
      detailPatch: DetailPatch | null;
      arcs: GlobeArcItem[];
      dots: GlobeDotItem[];
      pulses?: GlobePulseItem[];
      home?: RoutePoint | null;
      dotScale: number;
      lineScale: number;
      logicalWidth?: number;
    },
  ): GlobeBasis {
    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    const scale = safeW / (opts.logicalWidth ?? 360);
    const basis = buildGlobeBasis(opts.camLat, opts.camLon, opts.camD, safeW, safeH);

    // 1. WebGL sphere render
    if (this.ok && this.gl && this.program) {
      const gl = this.gl;
      if (this.glCanvas.width !== safeW || this.glCanvas.height !== safeH) {
        this.glCanvas.width = safeW;
        this.glCanvas.height = safeH;
      }
      gl.viewport(0, 0, safeW, safeH);
      gl.useProgram(this.program);

      if (opts.baseCanvas && opts.baseVersion && this.uploadedBaseVersion !== opts.baseVersion && this.baseTex) {
        try {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.baseTex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.baseCanvas);
          gl.generateMipmap(gl.TEXTURE_2D);
          this.uploadedBaseVersion = opts.baseVersion;
        } catch {
          // Keep previous texture if upload fails
        }
      }

      let detailValid = 0;
      if (opts.detailPatch && this.detailTex) {
        if (this.uploadedDetailKey !== opts.detailPatch.key) {
          try {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, this.detailTex);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.detailPatch.canvas);
            gl.generateMipmap(gl.TEXTURE_2D);
            this.uploadedDetailKey = opts.detailPatch.key;
          } catch {
            this.uploadedDetailKey = "";
          }
        }
        if (this.uploadedDetailKey === opts.detailPatch.key) {
          detailValid = 1;
          gl.uniform4f(
            this.uniforms.uDetailBounds,
            opts.detailPatch.mx0,
            opts.detailPatch.my0,
            opts.detailPatch.spanX,
            opts.detailPatch.spanY,
          );
        }
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.baseTex);
      gl.uniform1i(this.uniforms.uBaseTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.detailTex);
      gl.uniform1i(this.uniforms.uDetailTex, 1);

      gl.uniform1f(this.uniforms.uDetailValid, detailValid);
      gl.uniform3f(this.uniforms.uCamF, basis.F[0], basis.F[1], basis.F[2]);
      gl.uniform3f(this.uniforms.uCamR, basis.R[0], basis.R[1], basis.R[2]);
      gl.uniform3f(this.uniforms.uCamU, basis.U[0], basis.U[1], basis.U[2]);
      gl.uniform1f(this.uniforms.uCamD, basis.camD);
      gl.uniform1f(this.uniforms.uTanX, basis.tanX);
      gl.uniform1f(this.uniforms.uTanY, basis.tanY);
      gl.uniform1f(this.uniforms.uIsDark, opts.isDark ? 1 : 0);

      // preserveDrawingBuffer keeps the previous sphere intact while only
      // the route layers move. Invalidate on camera, image or size changes.
      const sphereKey = [safeW, safeH, opts.camLat, opts.camLon, opts.camD, opts.isDark,
        this.uploadedBaseVersion, detailValid ? this.uploadedDetailKey : ""].join(":");
      if (sphereKey !== this.lastSphereKey) {
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        this.lastSphereKey = sphereKey;
      }
      outCtx.save();
      outCtx.setTransform(1, 0, 0, 1, 0, 0);
      outCtx.drawImage(this.glCanvas, 0, 0, safeW, safeH);
      outCtx.restore();
    } else {
      outCtx.save();
      outCtx.setTransform(1, 0, 0, 1, 0, 0);
      outCtx.fillStyle = opts.isDark ? "#08111e" : "#162d47";
      outCtx.fillRect(0, 0, safeW, safeH);
      outCtx.restore();
    }

    // 2. 3D-projected arcs, dots, pulses & home dot in pixel space
    outCtx.save();
    outCtx.setTransform(1, 0, 0, 1, 0, 0);
    const dotScale = opts.dotScale;
    const lineScale = opts.lineScale;

    const NEAR_DEPTH = 1e-4;
    const pointDepth = (p: Vec3) =>
      -((p[0] - basis.C[0]) * basis.F[0] + (p[1] - basis.C[1]) * basis.F[1] + (p[2] - basis.C[2]) * basis.F[2]);
    const projectRaw = (p: Vec3): [number, number] => {
      const vx = p[0] - basis.C[0];
      const vy = p[1] - basis.C[1];
      const vz = p[2] - basis.C[2];
      const depth = Math.max(NEAR_DEPTH, -(vx * basis.F[0] + vy * basis.F[1] + vz * basis.F[2]));
      const ndcX = (vx * basis.R[0] + vy * basis.R[1] + vz * basis.R[2]) / (depth * basis.tanX);
      const ndcY = (vx * basis.U[0] + vy * basis.U[1] + vz * basis.U[2]) / (depth * basis.tanY);
      return [(ndcX * 0.5 + 0.5) * basis.width, (0.5 - ndcY * 0.5) * basis.height];
    };

    const strokeVisibleSegments = (pts3: Vec3[]) => {
      if (pts3.length < 2) return;
      outCtx.beginPath();
      let hasSeg = false;
      let prevDrawnIdx = -1;
      for (let k = 0; k < pts3.length - 1; k++) {
        const p0 = pts3[k];
        const p1 = pts3[k + 1];
        const d0 = pointDepth(p0);
        const d1 = pointDepth(p1);
        if (d0 <= NEAR_DEPTH && d1 <= NEAR_DEPTH) {
          prevDrawnIdx = -1;
          continue;
        }
        const pr0 = d0 > NEAR_DEPTH ? projectGlobe3D(p0, basis) : null;
        const pr1 = d1 > NEAR_DEPTH ? projectGlobe3D(p1, basis) : null;

        let x0: number;
        let y0: number;
        let x1: number;
        let y1: number;
        let cont = false;

        if (pr0 && pr1) {
          if (!pr0.visible && !pr1.visible) {
            prevDrawnIdx = -1;
            continue;
          }
          x0 = pr0.sx;
          y0 = pr0.sy;
          x1 = pr1.sx;
          y1 = pr1.sy;
          cont = prevDrawnIdx === k;
        } else if (pr0 && pr0.visible && d1 <= NEAR_DEPTH) {
          // Segment leaves front of camera -> clip p1 against camera near plane so arc never vanishes at close zoom!
          const t = (NEAR_DEPTH - d0) / (d1 - d0);
          const clip: Vec3 = [
            p0[0] + (p1[0] - p0[0]) * t,
            p0[1] + (p1[1] - p0[1]) * t,
            p0[2] + (p1[2] - p0[2]) * t,
          ];
          x0 = pr0.sx;
          y0 = pr0.sy;
          [x1, y1] = projectRaw(clip);
          cont = prevDrawnIdx === k;
        } else if (pr1 && pr1.visible && d0 <= NEAR_DEPTH) {
          // Segment enters from behind camera -> clip p0 against camera near plane so incoming flight stays attached!
          const t = (NEAR_DEPTH - d0) / (d1 - d0);
          const clip: Vec3 = [
            p0[0] + (p1[0] - p0[0]) * t,
            p0[1] + (p1[1] - p0[1]) * t,
            p0[2] + (p1[2] - p0[2]) * t,
          ];
          [x0, y0] = projectRaw(clip);
          x1 = pr1.sx;
          y1 = pr1.sy;
        } else {
          prevDrawnIdx = -1;
          continue;
        }

        if (!cont) outCtx.moveTo(x0, y0);
        outCtx.lineTo(x1, y1);
        hasSeg = true;
        prevDrawnIdx = d1 > NEAR_DEPTH && pr1?.visible ? k + 1 : -1;
      }
      if (hasSeg) outCtx.stroke();
    };

    for (let i = 0; i < opts.arcs.length; i++) {
      const arc = opts.arcs[i];
      if (arc.progress <= 0) continue;
      const fullPts = this.getArcPoints(arc);
      if (fullPts.length < 2) continue;
      const { pts, head } = arc.done ? { pts: fullPts, head: fullPts[fullPts.length - 1] } : slicePoints3D(fullPts, arc.progress);
      if (pts.length >= 2) {
        const baseColor = arc.isSelected ? "#ffffff" : arc.color;
        outCtx.lineCap = "round";
        outCtx.lineJoin = "round";

        // Outer glow pass
        outCtx.strokeStyle = baseColor;
        outCtx.lineWidth = Math.max(0.4, (arc.isSelected ? 5.2 : arc.done ? 2.8 : 4.2) * lineScale) * scale;
        outCtx.globalAlpha = arc.isSelected ? 0.30 : arc.done ? (arc.isFinale ? 0.18 : 0.15) : 0.26;
        strokeVisibleSegments(pts);

        // Crisp core pass
        outCtx.lineWidth = Math.max(
          0.4,
          (arc.isSelected ? 2.4 : arc.done ? (arc.isFinale ? 1.15 : 1.08) : 1.65) * lineScale,
        ) * scale;
        outCtx.globalAlpha = arc.isSelected ? 1 : arc.done ? (arc.isFinale ? 0.90 : 0.80) : 0.98;
        strokeVisibleSegments(pts);

        // White center highlight for active arc
        if (!arc.done) {
          outCtx.strokeStyle = "#ffffff";
          outCtx.lineWidth = Math.max(0.4, 0.6 * lineScale) * scale;
          outCtx.globalAlpha = 0.82;
          strokeVisibleSegments(pts);
        }
      }

      if (!arc.done && arc.showHead !== false) {
        const hp = projectGlobe3D(head, basis);
        if (hp.visible && arc.motionIcon) {
          const heading = motionHeading(fullPts, arc.progress, point => {
            const projected = projectGlobe3D(point, basis);
            return [projected.sx, projected.sy];
          });
          drawMotionIcon(outCtx, arc.motionIcon, hp.sx, hp.sy, heading, scale);
        } else if (hp.visible) {
          outCtx.globalAlpha = 0.26;
          outCtx.fillStyle = arc.color;
          outCtx.beginPath();
          outCtx.arc(hp.sx, hp.sy, Math.max(0.8, (arc.isAir ? 5.6 : 4.8) * dotScale) * scale, 0, Math.PI * 2);
          outCtx.fill();

          outCtx.globalAlpha = 1;
          outCtx.beginPath();
          outCtx.arc(hp.sx, hp.sy, Math.max(0.8, (arc.isAir ? 2.5 : 2.1) * dotScale) * scale, 0, Math.PI * 2);
          outCtx.fill();
          outCtx.strokeStyle = "#ffffff";
          outCtx.lineWidth = 0.9 * scale;
          outCtx.stroke();
        }
      }
    }

    // Pulses (Seoul / stay events)
    if (opts.pulses) {
      for (let i = 0; i < opts.pulses.length; i++) {
        const pl = opts.pulses[i];
        const pr = projectGlobe3D(geoToVec3(pl.lat, pl.lon), basis);
        if (!pr.visible) continue;
        outCtx.globalAlpha = pl.alpha;
        outCtx.strokeStyle = pl.color;
        outCtx.lineWidth = (pl.lineWidth ?? 1.4) * scale;
        outCtx.beginPath();
        outCtx.arc(pr.sx, pr.sy, pl.radius * scale, 0, Math.PI * 2);
        outCtx.stroke();
      }
    }

    // Region / stop dots
    for (let i = 0; i < opts.dots.length; i++) {
      const d = opts.dots[i];
      const pr = projectGlobe3D(geoToVec3(d.lat, d.lon), basis);
      if (!pr.visible) continue;
      if (d.haloColor && d.haloRadius) {
        outCtx.globalAlpha = d.haloAlpha ?? 0.26;
        outCtx.fillStyle = d.haloColor;
        outCtx.beginPath();
        outCtx.arc(pr.sx, pr.sy, Math.max(0.8, d.haloRadius * dotScale) * scale, 0, Math.PI * 2);
        outCtx.fill();
      }
      outCtx.globalAlpha = 0.96;
      outCtx.fillStyle = d.color;
      outCtx.beginPath();
      outCtx.arc(pr.sx, pr.sy, Math.max(0.8, d.radius * dotScale) * scale, 0, Math.PI * 2);
      outCtx.fill();
      if (d.strokeColor) {
        outCtx.strokeStyle = d.strokeColor;
        outCtx.lineWidth = (d.strokeWidth ?? 0.75) * scale;
        outCtx.stroke();
      }
    }

    // Home dot (minimal dot matching region dots)
    if (opts.home) {
      const hr = projectGlobe3D(geoToVec3(opts.home.lat, opts.home.lon), basis);
      if (hr.visible) {
        outCtx.globalAlpha = 0.28;
        outCtx.fillStyle = "#fef08a";
        outCtx.beginPath();
        outCtx.arc(hr.sx, hr.sy, Math.max(0.8, 6.5 * dotScale) * scale, 0, Math.PI * 2);
        outCtx.fill();

        outCtx.globalAlpha = 1;
        outCtx.beginPath();
        outCtx.arc(hr.sx, hr.sy, Math.max(0.8, 3.2 * dotScale) * scale, 0, Math.PI * 2);
        outCtx.fill();
        outCtx.strokeStyle = "rgba(255,255,255,0.88)";
        outCtx.lineWidth = 1.0 * scale;
        outCtx.stroke();
      }
    }

    outCtx.restore();
    return basis;
  }

  dispose() {
    this.arcCache.clear();
    if (this.gl) {
      if (this.baseTex) this.gl.deleteTexture(this.baseTex);
      if (this.detailTex) this.gl.deleteTexture(this.detailTex);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.program) this.gl.deleteProgram(this.program);
      this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    this.gl = null;
    this.program = null;
    this.quadBuf = null;
    this.baseTex = null;
    this.detailTex = null;
    this.glCanvas.width = 0;
    this.glCanvas.height = 0;
    this.ok = false;
  }
}

export function buildGlobeFrameDataFromPlan(
  plan: PlaybackPlan,
  elapsedMs: number,
): { arcs: GlobeArcItem[]; dots: GlobeDotItem[]; pulses: GlobePulseItem[]; lastStartedIdx: number; liveDistanceKm: number } {
  const isFinale = elapsedMs >= plan.introMs + plan.revealMs;
  const arcs: GlobeArcItem[] = [];
  const dots: GlobeDotItem[] = [];
  const pulses: GlobePulseItem[] = [];
  let lastStartedIdx = -1;
  let liveDistanceKm = 0;

  for (let i = 0; i < plan.timedEvents.length; i++) {
    const te = plan.timedEvents[i];
    if (elapsedMs < te.startMs) break;
    lastStartedIdx = i;

    const done = elapsedMs >= te.endMs;
    const rawU = done ? 1 : (elapsedMs - te.startMs) / Math.max(1, te.endMs - te.startMs);
    const eased = easeEventProgress(te.ev, rawU);

    if (te.ev.kind === "arc" && te.ev.coords.length >= 2) {
      liveDistanceKm += done ? te.ev.distKm : te.ev.distKm * eased;
      arcs.push({
        id: te.ev.id,
        fromLat: te.ev.from.lat,
        fromLon: te.ev.from.lon,
        toLat: te.ev.to.lat,
        toLon: te.ev.to.lon,
        isAir: te.ev.isAir,
        motionIcon: te.ev.motionIcon,
        color: te.ev.color,
        progress: eased,
        done,
        isFinale,
        showHead: !done,
      });
      if (done && te.ev.stop && !te.ev.stop.isHomeRegion) {
        dots.push({
          lat: te.ev.stop.lat,
          lon: te.ev.stop.lon,
          radius: te.ev.stop.isOverseas ? 2.6 : 1.9,
          color: te.ev.color,
          strokeColor: "rgba(255,255,255,0.68)",
          strokeWidth: 0.7,
        });
      }
    } else if (!done) {
      pulses.push({
        lat: te.ev.to.lat,
        lon: te.ev.to.lon,
        radius: 3 + rawU * 14,
        color: te.ev.color,
        alpha: Math.max(0, 1 - rawU),
        lineWidth: 1.4,
      });
    } else if (te.ev.kind === "overseas-stay" && te.ev.stop) {
      dots.push({
        lat: te.ev.stop.lat,
        lon: te.ev.stop.lon,
        radius: 3.0,
        color: te.ev.color,
        strokeColor: "rgba(255,255,255,0.72)",
        strokeWidth: 0.9,
      });
    }
  }

  return { arcs, dots, pulses, lastStartedIdx, liveDistanceKm };
}

export function buildStaticGlobeFrameData(
  events: RouteEvent[],
  stops: { lat: number; lon: number; isHomeRegion: boolean; isOverseas: boolean; regionKey: string; id: string }[],
  selectedEventId: string | null,
  selectedNodeId: string | null,
): { arcs: GlobeArcItem[]; dots: GlobeDotItem[] } {
  const arcs: GlobeArcItem[] = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.kind !== "arc" || ev.coords.length < 2) continue;
    arcs.push({
      id: ev.id,
      fromLat: ev.from.lat,
      fromLon: ev.from.lon,
      toLat: ev.to.lat,
      toLon: ev.to.lon,
      isAir: ev.isAir,
      motionIcon: ev.motionIcon,
      color: ev.color,
      progress: 1,
      done: true,
      isFinale: true,
      isSelected: selectedEventId === ev.id,
      showHead: false,
    });
  }

  const grouped = new Map<string, { lat: number; lon: number; isOverseas: boolean; visits: number; lastNodeId: string }>();
  for (const s of stops) {
    if (s.isHomeRegion) continue;
    const nodeId = `node:${s.id}`;
    const prev = grouped.get(s.regionKey);
    if (!prev) {
      grouped.set(s.regionKey, { lat: s.lat, lon: s.lon, isOverseas: s.isOverseas, visits: 1, lastNodeId: nodeId });
    } else {
      prev.visits += 1;
      prev.lastNodeId = nodeId;
    }
  }

  const dots: GlobeDotItem[] = [];
  for (const g of grouped.values()) {
    const isSel = selectedNodeId === g.lastNodeId;
    dots.push({
      lat: g.lat,
      lon: g.lon,
      radius: (g.isOverseas ? 2.9 : 2.2) + Math.min(1.2, Math.log2(g.visits) * 0.4) + (isSel ? 1.8 : 0),
      color: isSel ? "#fbbf24" : g.isOverseas ? "#a78bfa" : "#38bdf8",
      strokeColor: isSel ? "#ffffff" : "rgba(255,255,255,0.75)",
      strokeWidth: isSel ? 1.6 : 0.85,
    });
  }
  return { arcs, dots };
}

export function sampleGlobeCameraFromPlan(
  plan: PlaybackPlan,
  elapsedMs: number,
  width: number,
  height: number,
  baseCam?: CameraState,
): { camLat: number; camLon: number; camD: number; zoom: number; finaleFadeU: number } {
  const cam = baseCam ?? { lat: 36.3, pacLon: 127.8, zoom: 6.4 };
  const finaleStart = plan.introMs + plan.revealMs;
  const finaleFadeU =
    elapsedMs >= finaleStart ? Math.min(1, Math.max(0, (elapsedMs - finaleStart) / Math.max(1, plan.finaleZoomMs))) : 0;
  // Keep camera longitude aligned with plan.overview so the 3D globe -> 2D map dissolve stays seamless with no route drift
  const u = finaleFadeU < 0.5 ? 4 * finaleFadeU * finaleFadeU * finaleFadeU : 1 - Math.pow(-2 * finaleFadeU + 2, 3) / 2;
  const camLon = normalizeLon(cam.pacLon);
  const camD = zoomToGlobeDistance(cam.zoom, cam.lat, width, height);
  return { camLat: cam.lat, camLon, camD, zoom: cam.zoom, finaleFadeU: u };
}
