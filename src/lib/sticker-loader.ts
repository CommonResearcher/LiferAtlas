// Fast, bounded concurrent sticker loader for large life lists (up to 1,300+ species).
// Uses HTTP/2-friendly concurrency (16) with zero lossy canvas re-encoding, so images
// stay 100% original resolution while preventing WebKit decoder bursts.

const MAX_CONCURRENCY = 16;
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
