type StoredTaxon = { key: number; savedAt: number };

const taxonCache = new Map<string, number | null>();
const pendingTaxon = new Map<string, Promise<number | null>>();
const STORAGE_KEY = "lifer-atlas-gbif-taxon-v1";
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_STORED = 1000;
let storageLoaded = false;

function loadStorageCache() {
  if (storageLoaded || typeof window === "undefined") return;
  storageLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    const now = Date.now();
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        const entry = v as Partial<StoredTaxon> | null;
        if (entry && typeof entry.key === "number" && typeof entry.savedAt === "number" && now - entry.savedAt < CACHE_TTL_MS) {
          taxonCache.set(k, entry.key);
        }
      }
    }
  } catch {}
}

function saveStorageCache() {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const stored: Record<string, StoredTaxon> = {};
    for (const [k, v] of [...taxonCache.entries()].slice(-MAX_STORED)) {
      if (typeof v === "number") stored[k] = { key: v, savedAt: now };
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {}
}

export function loadGbifTaxonKey(scientific?: string): Promise<number | null> {
  const clean = scientific?.trim();
  if (!clean) return Promise.resolve(null);
  loadStorageCache();
  const cacheKey = clean.toLowerCase();
  if (taxonCache.has(cacheKey)) return Promise.resolve(taxonCache.get(cacheKey) ?? null);
  const existing = pendingTaxon.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<number | null> => {
    try {
      const url = `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(clean)}&class=Aves`;
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (!res.ok) return null;
      const data = await res.json();
      const matchType = data?.matchType;
      let resolved: number | null = null;
      if (matchType === "EXACT" || matchType === "FUZZY") {
        if (typeof data?.speciesKey === "number") {
          resolved = data.speciesKey;
        } else if ((data?.rank === "SPECIES" || data?.rank === "SUBSPECIES") && typeof data?.usageKey === "number") {
          resolved = data.usageKey;
        }
      }
      taxonCache.set(cacheKey, resolved);
      if (resolved !== null) saveStorageCache();
      return resolved;
    } catch {
      return null;
    }
  })().finally(() => {
    pendingTaxon.delete(cacheKey);
  });

  pendingTaxon.set(cacheKey, promise);
  return promise;
}

export type GbifMonthRange = { start: number; end: number };

export function gbifBasemapTileUrl(x: 0 | 1): string {
  return `https://tile.gbif.org/4326/omt/0/${x}/0@1x.png?style=gbif-geyser`;
}

function buildMonthParams(monthRange?: GbifMonthRange | null): string | null {
  if (!monthRange) return null;
  const start = Math.trunc(monthRange.start);
  const end = Math.trunc(monthRange.end);
  if (start < 1 || start > 12 || end < 1 || end > 12) return null;
  if (start === 1 && end === 12) return null;
  if (start === end) return `month=${start}`;
  if (start < end) return `month=${start},${end}`;
  const months: number[] = [];
  for (let m = start; m <= 12; m++) months.push(m);
  for (let m = 1; m <= end; m++) months.push(m);
  return months.map(m => `month=${m}`).join("&");
}

export function isGbifMonthFiltered(monthRange?: GbifMonthRange | null): boolean {
  return buildMonthParams(monthRange) !== null;
}

export function gbifDensityTileUrl(taxonKey: number, x: 0 | 1, monthRange?: GbifMonthRange | null): string {
  const monthParams = buildMonthParams(monthRange);
  if (!monthParams) {
    return `https://api.gbif.org/v2/map/occurrence/density/0/${x}/0@1x.png?srs=EPSG:4326&taxonKey=${taxonKey}&bin=hex&hexPerTile=60&style=classic.poly`;
  }
  return `https://api.gbif.org/v2/map/occurrence/adhoc/0/${x}/0@1x.png?srs=EPSG:4326&taxonKey=${taxonKey}&bin=hex&hexPerTile=18&style=classic.poly&${monthParams}`;
}

export function gbifMonthlyTileUrl(taxonKey: number, x: 0 | 1 | 2 | 3, y: 0 | 1, monthRange: GbifMonthRange): string {
  const monthParams = buildMonthParams(monthRange);
  if (!monthParams) {
    return `https://api.gbif.org/v2/map/occurrence/density/0/${Math.floor(x / 2)}/0@1x.png?srs=EPSG:4326&taxonKey=${taxonKey}&bin=hex&hexPerTile=60&style=classic.poly`;
  }
  return `https://api.gbif.org/v2/map/occurrence/adhoc/1/${x}/${y}@1x.png?srs=EPSG:4326&taxonKey=${taxonKey}&bin=hex&hexPerTile=30&style=classic.poly&${monthParams}`;
}

export function gbifSpeciesUrl(taxonKey: number): string {
  return `https://www.gbif.org/species/${taxonKey}`;
}
