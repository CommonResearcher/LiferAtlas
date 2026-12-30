type StoredTaxon = { key: number; savedAt: number };

const taxonCache = new Map<string, number | null>();
const pendingTaxon = new Map<string, Promise<number | null>>();
const STORAGE_KEY = "lifer-atlas-gbif-taxon-v2";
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

const EXACT_LEGACY_SCIENTIFIC: Record<string, string> = {
  "ardea coromanda": "Bubulcus coromandus",
  "ardea ibis": "Bubulcus ibis",
};

const LEGACY_GENUS_FALLBACKS: Record<string, string> = {
  Thinornis: "Charadrius",
  Anarhynchus: "Charadrius",
  Tachyspiza: "Accipiter",
  Astur: "Accipiter",
  Lophospiza: "Accipiter",
  Aerospiza: "Accipiter",
  Microspizias: "Accipiter",
  Botaurus: "Ixobrychus",
  Schoeniclus: "Emberiza",
  Fringillaria: "Emberiza",
  Melophus: "Emberiza",
  Nannus: "Troglodytes",
  Eudromias: "Charadrius",
  Ketupa: "Bubo",
  Icthyophaga: "Haliaeetus",
  Suthora: "Sinosuthora",
  Coloeus: "Corvus",
};

function buildGbifTaxonCandidates(scientific: string, aliases?: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (value?: string) => {
    const clean = value?.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  push(scientific);
  for (const alias of aliases ?? []) push(alias);

  const binomial = scientificBinomial(scientific);
  if (binomial && Object.hasOwn(EXACT_LEGACY_SCIENTIFIC, binomial)) {
    push(EXACT_LEGACY_SCIENTIFIC[binomial]);
  }

  const parts = scientific.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && Object.hasOwn(LEGACY_GENUS_FALLBACKS, parts[0])) {
    push(`${LEGACY_GENUS_FALLBACKS[parts[0]]} ${parts[1]}`);
  }

  return out;
}

export function loadGbifTaxonKey(scientific?: string, aliases?: string[]): Promise<number | null> {
  const clean = scientific?.trim();
  if (!clean) return Promise.resolve(null);
  loadStorageCache();
  const cacheKey = clean.toLowerCase();
  if (taxonCache.has(cacheKey)) return Promise.resolve(taxonCache.get(cacheKey) ?? null);
  const existing = pendingTaxon.get(cacheKey);
  if (existing) return existing;

  const candidates = buildGbifTaxonCandidates(clean, aliases);
  const promise = (async (): Promise<number | null> => {
    try {
      let sawNetworkSuccess = false;
      for (const candidate of candidates) {
        const url = `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(candidate)}&class=Aves`;
        const res = await fetch(url, { headers: { accept: "application/json" } });
        if (!res.ok) continue;
        sawNetworkSuccess = true;
        const data = await res.json();
        const matchType = data?.matchType;
        if (matchType === "EXACT" || matchType === "FUZZY") {
          let resolved: number | null = null;
          if (typeof data?.speciesKey === "number") {
            resolved = data.speciesKey;
          } else if ((data?.rank === "SPECIES" || data?.rank === "SUBSPECIES") && typeof data?.usageKey === "number") {
            resolved = data.usageKey;
          }
          if (resolved !== null) {
            taxonCache.set(cacheKey, resolved);
            saveStorageCache();
            return resolved;
          }
        }
      }
      if (sawNetworkSuccess) taxonCache.set(cacheKey, null);
      return null;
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

export function gbifVerbatimTileUrl(scientific: string, x: 0 | 1): string {
  return `https://api.gbif.org/v2/map/occurrence/adhoc/0/${x}/0@1x.png?srs=EPSG:4326&verbatimScientificName=${encodeURIComponent(scientific)}&bin=hex&hexPerTile=45&style=classic.poly`;
}

export function gbifVerbatimMonthlyTileUrl(scientific: string, x: 0 | 1 | 2 | 3, y: 0 | 1, monthRange: GbifMonthRange): string {
  const monthParams = buildMonthParams(monthRange);
  if (!monthParams) {
    return gbifVerbatimTileUrl(scientific, Math.floor(x / 2) as 0 | 1);
  }
  return `https://api.gbif.org/v2/map/occurrence/adhoc/1/${x}/${y}@1x.png?srs=EPSG:4326&verbatimScientificName=${encodeURIComponent(scientific)}&bin=hex&hexPerTile=30&style=classic.poly&${monthParams}`;
}

export function gbifSpeciesUrl(taxonKey: number): string {
  return `https://www.gbif.org/species/${taxonKey}`;
}

export const EBIRD_DATASET_KEY = "4fa7b334-ce0d-4e88-aaae-2e0c138d049e";

export type IucnCode = "LC" | "NT" | "VU" | "EN" | "CR" | "EW" | "EX" | "DD";
const VALID_IUCN_CODES = new Set<string>(["LC", "NT", "VU", "EN", "CR", "EW", "EX", "DD"]);

export type RarityTier = "common" | "uncommon" | "rare" | "very-rare";
export type CountryFrequencyData = { maxCount: number; counts: Record<string, number> };

type StoredValue<T> = { value: T; savedAt: number };

function createLocalCache<T>(storageKey: string, maxEntries: number) {
  const mem = new Map<string, T>();
  const pending = new Map<string, Promise<T | null>>();
  let loaded = false;

  const ensureLoaded = () => {
    if (loaded || typeof window === "undefined") return;
    loaded = true;
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) || "{}");
      const now = Date.now();
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) {
          const entry = v as Partial<StoredValue<T>> | null;
          if (entry && "value" in entry && typeof entry.savedAt === "number" && now - entry.savedAt < CACHE_TTL_MS) {
            mem.set(k, entry.value as T);
          }
        }
      }
    } catch {}
  };

  const persist = () => {
    if (typeof window === "undefined") return;
    try {
      const now = Date.now();
      const out: Record<string, StoredValue<T>> = {};
      for (const [k, v] of [...mem.entries()].slice(-maxEntries)) {
        out[k] = { value: v, savedAt: now };
      }
      localStorage.setItem(storageKey, JSON.stringify(out));
    } catch {}
  };

  return {
    get(key: string): { hit: boolean; value?: T } {
      ensureLoaded();
      if (!mem.has(key)) return { hit: false };
      return { hit: true, value: mem.get(key) };
    },
    set(key: string, value: T) {
      ensureLoaded();
      mem.set(key, value);
      persist();
    },
    getPending(key: string) {
      return pending.get(key);
    },
    setPending(key: string, promise: Promise<T | null>) {
      pending.set(key, promise);
      return promise.finally(() => {
        pending.delete(key);
      });
    },
  };
}

const iucnCache = createLocalCache<IucnCode | null>("lifer-atlas-gbif-iucn-v1", 1000);
const monthlyCache = createLocalCache<number[]>("lifer-atlas-gbif-monthly-v2", 400);
const countryFreqCache = createLocalCache<CountryFrequencyData>("lifer-atlas-gbif-country-freq-v2", 16);

function normalizeGbifCountry(country?: string): string {
  const cc = country?.trim().toUpperCase() ?? "";
  return cc && cc !== "XX" && /^[A-Z]{2}$/.test(cc) ? cc : "";
}

export function scientificBinomial(name?: string): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? `${parts[0]} ${parts[1]}`.toLowerCase() : (parts[0] ?? "").toLowerCase();
}

export function isMonthInRange(month: number, monthRange?: GbifMonthRange | null): boolean {
  if (!monthRange || !isGbifMonthFiltered(monthRange)) return true;
  const start = Math.trunc(monthRange.start);
  const end = Math.trunc(monthRange.end);
  return start <= end ? month >= start && month <= end : month >= start || month <= end;
}

export function classifyRarity(count: number, maxCount: number): RarityTier {
  if (maxCount <= 0) return "very-rare";
  const ratio = count / maxCount;
  if (ratio >= 0.01) return "common";
  if (ratio >= 0.001) return "uncommon";
  if (ratio >= 0.0001) return "rare";
  return "very-rare";
}

export function peekGbifIucnCategory(scientific?: string): IucnCode | null | undefined {
  const clean = scientific?.trim();
  if (!clean) return null;
  const cached = iucnCache.get(clean.toLowerCase());
  return cached.hit ? (cached.value ?? null) : undefined;
}

export function loadGbifIucnCategory(scientific?: string, aliases?: string[]): Promise<IucnCode | null> {
  const clean = scientific?.trim();
  if (!clean) return Promise.resolve(null);
  const cacheKey = clean.toLowerCase();
  const cached = iucnCache.get(cacheKey);
  if (cached.hit) return Promise.resolve(cached.value ?? null);
  const inflight = iucnCache.getPending(cacheKey);
  if (inflight) return inflight;

  return iucnCache.setPending(cacheKey, (async (): Promise<IucnCode | null> => {
    try {
      const taxonKey = await loadGbifTaxonKey(clean, aliases);
      if (taxonKey === null) {
        iucnCache.set(cacheKey, null);
        return null;
      }
      const res = await fetch(`https://api.gbif.org/v1/species/${taxonKey}/iucnRedListCategory`, {
        headers: { accept: "application/json" },
      });
      if (!res.ok) {
        if (res.status === 404) iucnCache.set(cacheKey, null);
        return null;
      }
      const data = await res.json();
      const rawCode = typeof data?.code === "string" ? data.code.trim().toUpperCase() : "";
      const code = VALID_IUCN_CODES.has(rawCode) ? (rawCode as IucnCode) : null;
      iucnCache.set(cacheKey, code);
      return code;
    } catch {
      return null;
    }
  })());
}

export function peekGbifMonthlyCounts(scientific?: string, country?: string): number[] | undefined {
  const clean = scientific?.trim();
  if (!clean) return undefined;
  const cc = normalizeGbifCountry(country);
  const cached = monthlyCache.get(`${cc || "WORLD"}:${clean.toLowerCase()}`);
  return cached.hit && Array.isArray(cached.value) ? cached.value : undefined;
}

export function lookupCountryFrequencyCount(
  countryFreq?: CountryFrequencyData | null,
  scientific?: string,
  aliases?: string[],
): number | undefined {
  if (!countryFreq) return undefined;
  const primary = scientificBinomial(scientific);
  if (primary && Object.hasOwn(countryFreq.counts, primary)) {
    return countryFreq.counts[primary];
  }
  if (!aliases?.length) return undefined;
  const seen = new Set<string>();
  let total = 0;
  let matched = false;
  for (const alias of aliases) {
    const b = scientificBinomial(alias);
    if (!b || seen.has(b)) continue;
    seen.add(b);
    if (Object.hasOwn(countryFreq.counts, b)) {
      total += countryFreq.counts[b];
      matched = true;
    }
  }
  return matched ? total : undefined;
}

async function fetchMonthlyFacets(queryParam: string, cc: string): Promise<number[] | null> {
  const url = `https://api.gbif.org/v1/occurrence/search?${queryParam}&datasetKey=${EBIRD_DATASET_KEY}&limit=0&facet=month&facetLimit=12${cc ? `&country=${cc}` : ""}`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) return null;
  const data = await res.json();
  const months = Array<number>(12).fill(0);
  const facets = Array.isArray(data?.facets?.[0]?.counts) ? data.facets[0].counts : [];
  for (const item of facets) {
    const m = Number.parseInt(String(item?.name ?? ""), 10);
    const count = typeof item?.count === "number" ? item.count : 0;
    if (m >= 1 && m <= 12) months[m - 1] += count;
  }
  return months;
}

export function loadGbifMonthlyCounts(
  scientific?: string,
  country?: string,
  aliases?: string[],
): Promise<number[] | null> {
  const clean = scientific?.trim();
  if (!clean) return Promise.resolve(null);
  const cc = normalizeGbifCountry(country);
  const cacheKey = `${cc || "WORLD"}:${clean.toLowerCase()}`;
  const cached = monthlyCache.get(cacheKey);
  if (cached.hit && Array.isArray(cached.value)) return Promise.resolve(cached.value);
  const inflight = monthlyCache.getPending(cacheKey);
  if (inflight) return inflight;

  return monthlyCache.setPending(cacheKey, (async (): Promise<number[] | null> => {
    try {
      const taxonKey = await loadGbifTaxonKey(clean, aliases);
      let firstResult: number[] | null = null;
      if (taxonKey !== null) {
        const months = await fetchMonthlyFacets(`taxonKey=${taxonKey}`, cc);
        if (months) {
          if (months.some(c => c > 0)) {
            monthlyCache.set(cacheKey, months);
            return months;
          }
          firstResult = months;
        }
      }
      const tried = new Set<string>();
      for (const candidate of [clean, ...(aliases ?? [])]) {
        const norm = candidate.trim();
        const key = norm.toLowerCase();
        if (!norm || tried.has(key)) continue;
        tried.add(key);
        const months = await fetchMonthlyFacets(`verbatimScientificName=${encodeURIComponent(norm)}`, cc);
        if (!months) continue;
        if (months.some(c => c > 0)) {
          monthlyCache.set(cacheKey, months);
          return months;
        }
        if (!firstResult) firstResult = months;
      }
      if (firstResult) monthlyCache.set(cacheKey, firstResult);
      return firstResult;
    } catch {
      return null;
    }
  })());
}

export function peekGbifCountryFrequencies(
  country?: string,
  monthRange?: GbifMonthRange | null,
): CountryFrequencyData | undefined {
  const cc = normalizeGbifCountry(country);
  if (!cc) return undefined;
  const monthParams = buildMonthParams(monthRange);
  const cached = countryFreqCache.get(`${cc}:${monthParams ?? "all"}`);
  return cached.hit && cached.value ? cached.value : undefined;
}

export function loadGbifCountryFrequencies(
  country?: string,
  monthRange?: GbifMonthRange | null,
): Promise<CountryFrequencyData | null> {
  const cc = normalizeGbifCountry(country);
  if (!cc) return Promise.resolve(null);
  const monthParams = buildMonthParams(monthRange);
  const cacheKey = `${cc}:${monthParams ?? "all"}`;
  const cached = countryFreqCache.get(cacheKey);
  if (cached.hit && cached.value) return Promise.resolve(cached.value);
  const inflight = countryFreqCache.getPending(cacheKey);
  if (inflight) return inflight;

  return countryFreqCache.setPending(cacheKey, (async (): Promise<CountryFrequencyData | null> => {
    try {
      const url = `https://api.gbif.org/v1/occurrence/search?country=${cc}&taxonKey=212&datasetKey=${EBIRD_DATASET_KEY}&limit=0&facet=verbatimScientificName&facetLimit=2500${monthParams ? `&${monthParams}` : ""}`;
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (!res.ok) return null;
      const data = await res.json();
      const counts: Record<string, number> = {};
      let maxCount = 0;
      const facets = Array.isArray(data?.facets?.[0]?.counts) ? data.facets[0].counts : [];
      for (const item of facets) {
        const binomial = scientificBinomial(typeof item?.name === "string" ? item.name : "");
        const count = typeof item?.count === "number" ? item.count : 0;
        if (!binomial || count <= 0) continue;
        const next = (counts[binomial] ?? 0) + count;
        counts[binomial] = next;
        if (next > maxCount) maxCount = next;
      }
      const result: CountryFrequencyData = { maxCount, counts };
      countryFreqCache.set(cacheKey, result);
      return result;
    } catch {
      return null;
    }
  })());
}
