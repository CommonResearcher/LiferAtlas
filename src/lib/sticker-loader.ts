// Low-memory concurrent sticker loader & downscaler for iOS Safari / large life lists.
// Reuses a single offscreen scratch canvas so hundreds of stickers never exhaust
// WebKit's IOSurface / GPU texture budget.

const MAX_CONCURRENCY = 6;
let activeLoads = 0;
const loadQueue: (() => void)[] = [];

function runQueued<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      activeLoads++;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeLoads--;
          const next = loadQueue.shift();
          if (next) next();
        });
    };
    if (activeLoads < MAX_CONCURRENCY) start();
    else loadQueue.push(start);
  });
}

export function containRect(
  natW: number,
  natH: number,
  boxSize: number,
): { x: number; y: number; w: number; h: number } {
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

export function loadCorsStickerImage(cdnUrl: string, rawUrl: string): Promise<HTMLImageElement | null> {
  const tryLoad = (url: string) =>
    new Promise<HTMLImageElement | null>(resolve => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  return runQueued(async () => {
    const first = await tryLoad(cdnUrl);
    if (first) return first;
    return tryLoad(rawUrl);
  });
}

let thumbCanvas: HTMLCanvasElement | null = null;
let thumbEncodeChain: Promise<unknown> = Promise.resolve();
const thumbUrlCache = new Map<string, string>();
const thumbPending = new Map<string, Promise<string | null>>();
const MAX_THUMB_CACHE = 900;

function encodeDownscaled(img: HTMLImageElement, maxPx: number): Promise<Blob | null> {
  const run = async (): Promise<Blob | null> => {
    if (typeof document === "undefined") return null;
    if (!thumbCanvas) thumbCanvas = document.createElement("canvas");
    const ctx = thumbCanvas.getContext("2d");
    if (!ctx) return null;
    const fit = containRect(img.naturalWidth, img.naturalHeight, maxPx);
    const outW = Math.max(1, Math.round(fit.w));
    const outH = Math.max(1, Math.round(fit.h));
    if (thumbCanvas.width !== outW) thumbCanvas.width = outW;
    if (thumbCanvas.height !== outH) thumbCanvas.height = outH;
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);
    // Release full-resolution source bitmap promptly after blitting.
    img.src = "";

    const blob = await new Promise<Blob | null>(resolve => {
      try {
        thumbCanvas!.toBlob(b => resolve(b), "image/webp", 0.88);
      } catch {
        resolve(null);
      }
    });
    if (blob) return blob;
    return new Promise<Blob | null>(resolve => {
      try {
        thumbCanvas!.toBlob(b => resolve(b), "image/png");
      } catch {
        resolve(null);
      }
    });
  };
  const next = thumbEncodeChain.then(run, run);
  thumbEncodeChain = next.catch(() => {});
  return next;
}

function evictOldestThumbIfNeeded() {
  if (thumbUrlCache.size <= MAX_THUMB_CACHE) return;
  const oldest = thumbUrlCache.entries().next();
  if (oldest.done) return;
  const [k, url] = oldest.value;
  thumbUrlCache.delete(k);
  if (url.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
}

// Loads a remote sticker and downscales it into a compact Blob URL (e.g. 128x128),
// releasing the full-resolution decoded bitmap immediately.
export function loadThumbStickerUrl(cdnUrl: string, rawUrl: string, maxPx = 128): Promise<string | null> {
  const cacheKey = `${maxPx}|${cdnUrl}`;
  const hit = thumbUrlCache.get(cacheKey);
  if (hit) return Promise.resolve(hit);
  const existing = thumbPending.get(cacheKey);
  if (existing) return existing;

  const promise = loadCorsStickerImage(cdnUrl, rawUrl)
    .then(async img => {
      if (!img) return null;
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      // Already small enough — no need to re-encode.
      if (natW > 0 && natH > 0 && natW <= maxPx * 1.25 && natH <= maxPx * 1.25) {
        const direct = img.currentSrc || img.src;
        thumbUrlCache.set(cacheKey, direct);
        evictOldestThumbIfNeeded();
        return direct;
      }
      const blob = await encodeDownscaled(img, maxPx);
      if (!blob) return cdnUrl;
      const url = URL.createObjectURL(blob);
      thumbUrlCache.set(cacheKey, url);
      evictOldestThumbIfNeeded();
      return url;
    })
    .finally(() => {
      thumbPending.delete(cacheKey);
    });

  thumbPending.set(cacheKey, promise);
  return promise;
}
