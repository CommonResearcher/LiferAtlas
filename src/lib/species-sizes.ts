export type SizeDict = Record<string, number>;

let cachedSizeDict: SizeDict | null = null;
let sizeDictPromise: Promise<SizeDict | null> | null = null;

export function getCachedSizeDict(): SizeDict | null {
  return cachedSizeDict;
}

export function loadSizeDict(): Promise<SizeDict | null> {
  if (cachedSizeDict) return Promise.resolve(cachedSizeDict);
  if (!sizeDictPromise) {
    sizeDictPromise = import("bird-taxonomy/data/species-sizes.json")
      .then(mod => {
        cachedSizeDict = (mod.default ?? mod) as unknown as SizeDict;
        return cachedSizeDict;
      })
      .catch(() => null);
  }
  return sizeDictPromise;
}

export function speciesSizeCm(sizes: SizeDict | null | undefined, code?: string, fallback = 24): number {
  const key = code?.toLowerCase();
  if (key && sizes && Object.hasOwn(sizes, key)) return sizes[key];
  return fallback;
}

// Maps slider 0..100 to exponent p in [0, 1]:
//   0   -> p = 0.00 (all birds identical size)
//   50  -> p = 0.30 (smooth log-like relative size difference)
//   100 -> p = 1.00 (exact 1:1 real-world body length ratio)
export function sizeExponent(sizeWeight: number): number {
  const t = Math.max(0, Math.min(1, sizeWeight / 100));
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return Math.pow(t, 1.75);
}

export function sizeWeightLabel(sizeWeight: number): string {
  if (sizeWeight <= 0) return "동일";
  if (sizeWeight >= 100) return "실제 비율";
  return `로그 ${sizeWeight}%`;
}

export function medianSizeCm(lengths: number[], fallback = 24): number {
  if (!lengths.length) return fallback;
  const sorted = [...lengths].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || fallback;
}

export function relativeSizeFactor(sizeCm: number, refCm: number, sizeWeight: number): number {
  const p = sizeExponent(sizeWeight);
  if (p <= 0) return 1;
  return Math.pow(Math.max(4, sizeCm) / Math.max(4, refCm), p);
}
